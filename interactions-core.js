// interactions-core.js
import * as THREE from 'three';
import {
  setPlaneSprite,
  resetPlaneSprite,
  getScenePlaneMeshByName
} from './scenePlanes.js';

import {
  IS_MOBILE,
  characterInteractionsConfig
} from './interactions-config.js';

import {
  initCurtainStep,
  handleCurtainDragMove,
  handleCurtainPointerUp,
  updateCurtainAnimations,
  autoCloseCurtainStep
} from './student-interactions.js';

// =========================
//  ÉTAT INTERNE
// =========================

let coreRef = null;
let domElementRef = null;

const raycaster = new THREE.Raycaster();
const pointerNDC = new THREE.Vector2();

// characterStates[charName] = {
//   steps: [ ... ],
//   decorGateActive: false,
//   decorFlipped: false,
//   decorFlipAnim: { ... }
// }
const characterStates = {};

let activeCharacterName = null;

// Changement de perso → fermeture auto de l'ancien, ouverture du nouveau
let autoClosing = false;
let autoClosingCharacterName = null;
let pendingCharacterName = null;

// Quand un perso vient d'être activé, on initialise sa séquence
let characterJustActivatedName = null;

// Drag
let dragging = false;
let dragStep = null;
let dragStartY = 0;
let dragStartX = 0;
let dragStartProgress = 0;

// Vitesse de fermeture auto
const BASE_AUTO_CLOSE_SPEED = 2.0;
let currentAutoCloseSpeed = BASE_AUTO_CLOSE_SPEED;

// =========================
//  INIT
// =========================

export function initInteractions(core, domElement) {
  coreRef = core;
  domElementRef = domElement;

  Object.keys(characterInteractionsConfig).forEach((charName) => {
    const cfg = characterInteractionsConfig[charName];
    const steps = cfg.sequence.map((stepCfg) => ({
      config: stepCfg,
      mesh: null,
      baseY: null,
      progress: 0,
      isAnimated: false,
      curtainRewindStarted: false,
      curtainDragStarted: false,
      isSnapping: false,
      snapTarget: null
    }));
        characterStates[charName] = {
        steps,
        // état pour le "gate" decor2 / decor2bis
        decorGateActive: false,
        decorFlipped: false,
        decorFlipAnim: null,
        decorClosedRot2: null,      // rotation "fermée" de decor2
        decorClosedRot2bis: null    // rotation "fermée" de decor2bis
        };
  });
}

// Calcule une vitesse de rembobinage en fonction de tout ce qui est ouvert
function recomputeAutoCloseSpeed(charName) {
  const state = characterStates[charName];
  if (!state) {
    currentAutoCloseSpeed = BASE_AUTO_CLOSE_SPEED;
    return;
  }

  let total = 0;

  state.steps.forEach((step) => {
    total += step.progress;
  });

  if (state.decorFlipped) {
    total += 1; // décor ouvert compte pour un bloc
  }

  if (total < 0.2) total = 0.2;

  const TARGET_TIME = 1.2; // durée cible du rembobinage (≈ durée du dézoom)
  currentAutoCloseSpeed = total / TARGET_TIME;
}

// =========================
//  UTILITAIRES MESH
// =========================

function findMeshByNameFlexible(id) {
  if (!coreRef || !coreRef.scene) return null;

  const target = id.toLowerCase();
  let found = null;

  coreRef.scene.traverse((obj) => {
    if (found) return;
    if (!obj.name) return;
    const n = obj.name.toLowerCase();
    if (n === target || n.includes(target)) {
      found = obj;
    }
  });

  if (!found) {
    console.warn(
      `[Interactions] Aucun mesh trouvé pour id "${id}" dans la scène.`
    );
  } else {
    console.log(`[Interactions] Mesh trouvé pour "${id}" :`, found.name);
  }

  return found;
}

function ensureStepMesh(step) {
  if (step.mesh && step.baseY !== null) return;
  if (!coreRef || !coreRef.scene) return;

  const id = step.config.id;
  const mesh = findMeshByNameFlexible(id);
  if (!mesh) return;

  step.mesh = mesh;
  step.baseY = mesh.position.y;
}

// =========================
//  SPRITES GÉNÉRIQUES
// =========================

function setStepSprite(step, animated) {
  ensureStepMesh(step);
  if (!step.mesh) return;

  const cfg = step.config;

  // éviter de recharger la même texture si l'état ne change pas
  if (cfg.type !== 'curtain' && step.isAnimated === animated) return;

  if (animated && cfg.animSprite) {
    setPlaneSprite(
      step.mesh,
      cfg.animSprite,
      cfg.animFrames || 1,
      cfg.animFps || 0
    );
    step.isAnimated = true;
  } else if (cfg.staticSprite) {
    setPlaneSprite(
      step.mesh,
      cfg.staticSprite,
      cfg.staticFrames || 1,
      cfg.staticFps || 0
    );
    step.isAnimated = false;
  }
}

// =========================
//  CHANGEMENT DE PERSONNAGE
// =========================

export function setActiveCharacter(charName) {
  // 0) Aucun changement demandé
  if (charName === activeCharacterName) {
    return;
  }

  // 1) Désactivation explicite (re-clic)
  if (!charName) {
    if (!activeCharacterName) {
      // déjà aucun : reset global
      Object.values(characterStates).forEach((state) => {
        state.steps.forEach((step) => {
          ensureStepMesh(step);
          step.progress = 0;
          step.isAnimated = false;
          step.curtainRewindStarted = false;
          step.curtainDragStarted = false;
          step.isSnapping = false;
          step.snapTarget = null;
          applyStepTransform(step);
          const cfg = step.config;
          if (cfg.type === 'curtain' && cfg.staticSprite && step.mesh) {
            // retour à rideau.png
            setPlaneSprite(
              step.mesh,
              cfg.staticSprite,
              cfg.staticFrames || 1,
              cfg.staticFps || 0
            );
          } else {
            setStepSprite(step, false);
          }
        });

        // reset du gate décor
        state.decorGateActive = false;
        state.decorFlipped = false;
        state.decorFlipAnim = null;
      });

      activeCharacterName = null;
      autoClosing = false;
      autoClosingCharacterName = null;
      pendingCharacterName = null;
      characterJustActivatedName = null;
      dragging = false;
      dragStep = null;
      return;
    }

    // il y a un personnage actif → rembobinage
    autoClosing = true;
    autoClosingCharacterName = activeCharacterName;
    pendingCharacterName = null;
    dragging = false;
    dragStep = null;

    recomputeAutoCloseSpeed(autoClosingCharacterName);
    return;
  }

  // 2) Aucun personnage actif → activation directe
  if (!activeCharacterName) {
    activeCharacterName = charName;
    autoClosing = false;
    autoClosingCharacterName = null;
    pendingCharacterName = null;
    characterJustActivatedName = charName;
    dragging = false;
    dragStep = null;
    return;
  }

  // 3) Passage d'un personnage A à un autre B
  autoClosing = true;
  autoClosingCharacterName = activeCharacterName;
  pendingCharacterName = charName;
  dragging = false;
  dragStep = null;

  recomputeAutoCloseSpeed(autoClosingCharacterName);
}

// =========================
//  LOGIQUE DE SÉQUENCE
// =========================

function getNextOpenableStep(steps, threshold = 0.98) {
  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];

    if (step.progress >= threshold) continue;

    let allPrevOpen = true;
    for (let j = 0; j < i; j++) {
      if (steps[j].progress < threshold) {
        allPrevOpen = false;
        break;
      }
    }
    if (allPrevOpen) return step;
  }
  return null;
}

function getLastClosableStep(steps, threshold = 0.02) {
  let last = null;
  for (let i = 0; i < steps.length; i++) {
    if (steps[i].progress > threshold) {
      last = steps[i];
    }
  }
  return last;
}

function initSequenceForCharacter(charName) {
  const state = characterStates[charName];
  if (!state) return;

  state.steps.forEach((step) => {
    const cfg = step.config;
    ensureStepMesh(step);

    step.progress = 0;
    step.isAnimated = false;
    step.curtainRewindStarted = false;
    step.curtainDragStarted = false;
    step.isSnapping = false;
    step.snapTarget = null;
    applyStepTransform(step);

    if (cfg.type === 'curtain') {
      // logique rideau déléguée au module spécifique
      initCurtainStep(step, cfg);
    } else {
      // autres steps en statique au départ
      setStepSprite(step, false);
    }
  });

  // reset aussi le gate décor à l'activation
  state.decorGateActive = false;
  state.decorFlipped = false;
  state.decorFlipAnim = null;
}

// =========================
//  DRAG
// =========================

export function handlePointerDown(event) {
  if (!coreRef || !domElementRef) return;
  if (!activeCharacterName) return;
  if (autoClosing) return;

  const state = characterStates[activeCharacterName];
  if (!state) return;

  const steps = state.steps;
  if (!steps.length) return;

  const rect = domElementRef.getBoundingClientRect();
  const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  const y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

  pointerNDC.set(x, y);
  raycaster.setFromCamera(pointerNDC, coreRef.camera);

  let openable = getNextOpenableStep(steps);
  let closable = getLastClosableStep(steps);

  // 1) Gate décor : tant que decor2/decor2bis n'ont pas été "validés",
  // on empêche grasse1 d'être openable.
  if (
    activeCharacterName === 'student' &&
    state.decorGateActive &&
    !state.decorFlipped &&
    openable &&
    openable.config.id === 'grasse1'
  ) {
    openable = null;
  }

  // 2) Décor ouvert (battants retournés) :
  // on bloque toute interaction avec le rideau
if (
  activeCharacterName === 'student' &&
  (state.decorFlipped || state.decorFlipAnim)
) {
  if (openable && openable.config.type === 'curtain') {
    openable = null;
  }
  if (closable && closable.config.type === 'curtain') {
    closable = null;
  }
  }

  const candidates = [];
  if (openable) {
    ensureStepMesh(openable);
    if (openable.mesh) candidates.push(openable.mesh);
  }
  if (closable && closable !== openable) {
    ensureStepMesh(closable);
    if (closable.mesh) candidates.push(closable.mesh);
  }

  if (!candidates.length) return;

  const intersects = raycaster.intersectObjects(candidates, false);
  if (!intersects.length) return;

  const intersectedMesh = intersects[0].object;
  const step = steps.find((s) => s.mesh === intersectedMesh);
  if (!step) return;

  dragging = true;
  dragStep = step;
  dragStartY = event.clientY;
  dragStartX = event.clientX;
  dragStartProgress = step.progress;

  step.isSnapping = false;
  step.snapTarget = null;
}

export function handlePointerMove(event) {
  if (!dragging || !dragStep) return;
  if (autoClosing) return;

  const cfg = dragStep.config;
  const basePixelsForFull = cfg.dragPixelsForFull || 300;

  // drag plus court / sensible sur mobile
  let pixelsForFull = basePixelsForFull;
  if (IS_MOBILE) {
    if (cfg.type === 'curtain') {
      // rideau : geste horizontal
      pixelsForFull = basePixelsForFull * 0.35;
    } else {
      // grasse1 / plante2 : drag vertical
      pixelsForFull = basePixelsForFull * 0.4;
    }
  }

  let deltaProgress = 0;

  if (cfg.type === 'curtain') {
    const deltaPixels = event.clientX - dragStartX;
    deltaProgress = deltaPixels / pixelsForFull;
  } else {
    const deltaPixels = dragStartY - event.clientY;
    deltaProgress = deltaPixels / pixelsForFull;
  }

  let targetProgress = dragStartProgress + deltaProgress;
  targetProgress = Math.max(0, Math.min(1, targetProgress));

  if (cfg.type === 'curtain') {
    dragStep.progress = targetProgress;
  } else {
    if (IS_MOBILE) {
      dragStep.progress = targetProgress;
    } else {
      const SMOOTH = 0.3;
      dragStep.progress = THREE.MathUtils.lerp(
        dragStep.progress,
        targetProgress,
        SMOOTH
      );
    }
  }

  applyStepTransform(dragStep);

  if (cfg.type === 'curtain') {
    handleCurtainDragMove(dragStep, cfg, dragStartProgress);
  }
}

// =========================
//  CLICK / POINTER UP
// =========================

function startDecorFlipAnimation(state, decor2, decor2bis, angle2, angle2bis) {
  if (!decor2 && !decor2bis) return;

  // On récupère les côtés du rideau
  const leftCurtain  = getScenePlaneMeshByName('rideaug');
  const rightCurtain = getScenePlaneMeshByName('rideaud');
  const coupole = getScenePlaneMeshByName('coupole');

  // On déduit si on est en ouverture ou fermeture :
  // - decorFlipped === false  -> on OUVRE
  // - decorFlipped === true   -> on FERME
  const isOpening = !state.decorFlipped;
  const SCALE_FACTOR = 2; // +20% en mode ouvert

  // --- SCALE de départ (X uniquement)
  const startScale2       = decor2       ? decor2.scale.x       : 1;
  const startScale2bis    = decor2bis    ? decor2bis.scale.x    : 1;
  const startScaleLeft    = leftCurtain  ? leftCurtain.scale.x  : 1;
  const startScaleRight   = rightCurtain ? rightCurtain.scale.x : 1;

  // scale d'arrivée (en fin d'anim)
  const targetScale = (start) =>
    isOpening ? start * SCALE_FACTOR : start / SCALE_FACTOR;

  // --- POSITION X de départ
  const startPos2       = decor2       ? decor2.position.x       : 0;
  const startPos2bis    = decor2bis    ? decor2bis.position.x    : 0;
  const startPosLeft    = leftCurtain  ? leftCurtain.position.x  : 0;
  const startPosRight   = rightCurtain ? rightCurtain.position.x : 0;

  // décalage léger sur X
  const SHIFT_X = 0.8; // à ajuster si besoin (0.2 = très léger, 1 = plus large)

  // Quand on OUVRE :
  //  - decor2  et rideaud vont légèrement à gauche (-X)
  //  - decor2bis et rideaug vont légèrement à droite (+X)
  // Quand on FERME, on revient à la position d'origine.
  const targetPos2    = isOpening ? startPos2    - SHIFT_X : startPos2    + SHIFT_X;
  const targetPos2bis = isOpening ? startPos2bis + SHIFT_X : startPos2bis - SHIFT_X;
  const targetPosLeft = isOpening ? startPosLeft + SHIFT_X : startPosLeft - SHIFT_X;
  const targetPosRight= isOpening ? startPosRight- SHIFT_X : startPosRight+ SHIFT_X;

  // --- POSITION Y de la coupole
  const startCoupoleY = coupole ? coupole.position.y : 0;
  const COUPOLE_SHIFT_Y = 2.7; // ajuste la hauteur comme tu veux
  const targetCoupoleY = isOpening
    ? startCoupoleY + COUPOLE_SHIFT_Y   // ouverture → monte
    : startCoupoleY - COUPOLE_SHIFT_Y;  // fermeture → redescend

  state.decorFlipAnim = {
    elapsed: 0,
    duration: 1.0,
    isOpening,

    // Battants décor
    decor2,
    decor2bis,
    startRot2:    decor2    ? decor2.rotation.z    : 0,
    startRot2bis: decor2bis ? decor2bis.rotation.z : 0,
    deltaRot2:    decor2    ? angle2               : 0,
    deltaRot2bis: decor2bis ? angle2bis            : 0,

    // Côtés de rideau
    leftCurtain,
    rightCurtain,
    startRotLeft:  leftCurtain  ? leftCurtain.rotation.z  : 0,
    deltaRotLeft:  leftCurtain  ? angle2bis               : 0,
    startRotRight: rightCurtain ? rightCurtain.rotation.z : 0,
    deltaRotRight: rightCurtain ? angle2                  : 0,

    // SCALE X
    startScale2,
    startScale2bis,
    startScaleLeft,
    startScaleRight,
    targetScale2:     targetScale(startScale2),
    targetScale2bis:  targetScale(startScale2bis),
    targetScaleLeft:  targetScale(startScaleLeft),
    targetScaleRight: targetScale(startScaleRight),

    // POSITION X
    startPos2,
    startPos2bis,
    startPosLeft,
    startPosRight,
    targetPos2,
    targetPos2bis,
    targetPosLeft,
    targetPosRight,

    // COUPOLE
    coupole,
    startCoupoleY,
    targetCoupoleY
  };
}



function activateGrasse1Step(state) {
  const step = state.steps.find((s) => s.config.id === 'grasse1');
  if (!step) return;
  if (step.progress < 0) step.progress = 0;
}

function resetGrasse1Step(state) {
  const step = state.steps.find((s) => s.config.id === 'grasse1');
  if (!step) return;

  step.progress = 0;
  applyStepTransform(step);
  setStepSprite(step, false);
}

function activateDecorGate(state) {
  if (!coreRef || !coreRef.scene) return;

  const decor2 = findMeshByNameFlexible('decor2');
  const decor2bis = findMeshByNameFlexible('decor2bis');

  state.decorGateActive = true;
  // pas encore validé (pas “ouvert”)
  state.decorFlipped = false;
  state.decorFlipAnim = null;

  // 👉 ICI : on passe en spritesheet décor animée
  if (decor2) {
    setPlaneSprite(decor2, 'images/decorAnime.png', 8, 8);
  }
  if (decor2bis) {
    setPlaneSprite(decor2bis, 'images/decorAnime.png', 8, 8);
  }
}



function handleDecorGateClick(event) {
  if (autoClosing) return;
  if (!activeCharacterName) return;
  if (!coreRef || !coreRef.scene || !coreRef.camera || !domElementRef) return;

  const state = characterStates[activeCharacterName];
  if (!state) return;

  // bloque les clics pendant la rotation
  if (state.decorFlipAnim) return;

  if (activeCharacterName !== 'student') return;

  const decor2 = findMeshByNameFlexible('decor2');
  const decor2bis = findMeshByNameFlexible('decor2bis');
  const rideaug = getScenePlaneMeshByName('rideaug');
  const rideaud = getScenePlaneMeshByName('rideaud');

  // on veut pouvoir cliquer :
  // - sur les 2 battants de décor (recto + verso)
  // - sur les 2 côtés de rideau (recto + verso)
  const candidates = [];
  if (decor2) candidates.push(decor2);
  if (decor2bis) candidates.push(decor2bis);
  if (rideaug) candidates.push(rideaug);
  if (rideaud) candidates.push(rideaud);
  if (!candidates.length) return;

  const rect = domElementRef.getBoundingClientRect();
  const x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  const y = -((event.clientY - rect.top) / rect.height) * 2 + 1;

  pointerNDC.set(x, y);
  raycaster.setFromCamera(pointerNDC, coreRef.camera);

  // 👇 IMPORTANT : "true" pour inclure les enfants (les meshes du dos)
  const intersects = raycaster.intersectObjects(candidates, true);
  if (!intersects.length) return;


  const curtainStep =
    state.steps.find((s) => s.config.id === 'rideau') ||
    state.steps.find((s) => s.config.type === 'curtain');

  const grasse1Step = state.steps.find((s) => s.config.id === 'grasse1');
  const GRASSE_THRESHOLD = 0.02;

  if (!state.decorFlipped) {
    // ─────────────
    // OUVERTURE
    // ─────────────
    if (!state.decorGateActive) return;
    if (!curtainStep || curtainStep.progress < 0.98) return;

    // rotation 180° / -180° sur Z
    startDecorFlipAnimation(state, decor2, decor2bis, -Math.PI, Math.PI);

    // 🔁 ICI : au moment où on ouvre, on passe en face.png (1 frame)
    if (decor2) {
      setPlaneSprite(decor2, 'images/face.png', 1, 0);
    }
    if (decor2bis) {
      setPlaneSprite(decor2bis, 'images/face.png', 1, 0);
    }

    state.decorFlipped = true;
    // (activation grasse1 si tu le fais ici)
    // activateGrasse1Step(state);

  } else {
    // ─────────────
    // FERMETURE
    // ─────────────
    if (grasse1Step && grasse1Step.progress > GRASSE_THRESHOLD) {
      return;
    }

    startDecorFlipAnimation(state, decor2, decor2bis, Math.PI, -Math.PI);

    // à la fin de la fermeture, tu peux les remettre en decorAnime
    // (dans updateDecorFlip ou ici après rotation)
    if (decor2) {
      setPlaneSprite(decor2, 'images/decorAnime.png', 8, 8);
    }
    if (decor2bis) {
      setPlaneSprite(decor2bis, 'images/decorAnime.png', 8, 8);
    }

    state.decorFlipped = false;
  }
}


export function handlePointerUp(event) {
  const wasDragging = dragging;
  const step = dragStep;
  const cfg = step ? step.config : null;

  if (wasDragging && step && cfg) {
    dragging = false;
    dragStep = null;

    step.progress = Math.max(0, Math.min(1, step.progress));
    applyStepTransform(step);

    if (cfg.type === 'curtain') {
      handleCurtainPointerUp(step, cfg, activeCharacterName, autoClosing);
    } else if (cfg.type === 'pullUp' || !cfg.type) {
      const SNAP_THRESHOLD = 0.2;

      let target = null;
      if (step.progress > 1 - SNAP_THRESHOLD) {
        target = 1;
      } else if (step.progress < SNAP_THRESHOLD) {
        target = 0;
      }

      if (target !== null) {
        step.snapTarget = target;
        step.isSnapping = true;
      }
    }
  }

  if (event) {
    handleDecorGateClick(event);
  }

  dragging = false;
  dragStep = null;
}

// =========================
//  TRANSFORM
// =========================

function applyStepTransform(step) {
  ensureStepMesh(step);
  if (!step.mesh || step.baseY === null) return;

  const mesh = step.mesh;
  const cfg = step.config;

  if (cfg.type === 'pullUp' || !cfg.type) {
    const baseY = step.baseY;
    const maxOffset = cfg.maxOffset || 0;
    mesh.position.y = baseY + step.progress * maxOffset;
  }
}

// =========================
//  ANIMATIONS DES SPRITES
// =========================
function updateStepAnimations() {
  if (!activeCharacterName) return;

  const state = characterStates[activeCharacterName];
  if (!state) return;

  const steps = state.steps;
  let openable = getNextOpenableStep(steps);

  // Gate décor : tant que decor2/decor2bis ne sont pas “validés”,
  // on bloque grasse1
  if (
    activeCharacterName === 'student' &&
    state.decorGateActive &&
    !state.decorFlipped &&
    openable &&
    openable.config.id === 'grasse1'
  ) {
    openable = null;
  }

  steps.forEach((step) => {
    const cfg = step.config;

if (cfg.type === 'curtain') {
  // logique spécifique rideau (rideauG / rideauD) gérée dans student-interactions
  updateCurtainAnimations(step, cfg, autoClosing);

  // 🔁 Si le rideau N'EST PLUS complètement fermé,
  // alors on désactive le gate décor et on remet les décors en face.png
  if (
    activeCharacterName === 'student' &&
    !autoClosing &&
    step.config.id === 'rideau' &&
    step.progress < 0.98 &&
    state.decorGateActive &&      // gate encore actif
    !state.decorFlipped           // décor encore en mode "fermé" (decorAnime)
  ) {
    state.decorGateActive = false;
    state.decorFlipAnim = null;

    const decor2 = findMeshByNameFlexible('decor2');
    const decor2bis = findMeshByNameFlexible('decor2bis');

    if (decor2) {
      setPlaneSprite(decor2, 'images/face.png', 1, 0);
    }
    if (decor2bis) {
      setPlaneSprite(decor2bis, 'images/face.png', 1, 0);
    }
  }

  // 👉 Quand le rideau est complètement tiré, on active le gate décor
  if (
    activeCharacterName === 'student' &&
    !autoClosing &&
    step.config.id === 'rideau' &&
    step.progress >= 0.98 &&
    !state.decorGateActive &&
    !state.decorFlipped
  ) {
    activateDecorGate(state);
  }
    } else {
      if (step === openable && step.progress < 0.999) {
        // rideau en train de s’ouvrir (spritesheetR)
        setStepSprite(step, true);

      } else if (cfg.endSprite && step.progress >= 0.98) {
        // rideau complètement fermé → endSprite (rideauEnd.png)
        ensureStepMesh(step);
        if (step.mesh) {
          setPlaneSprite(step.mesh, cfg.endSprite, 1, 0);
          step.isAnimated = false;
        }
      } else {
        setStepSprite(step, false);
      }
    }

  });
}


// =========================
//  SNAP ANIMÉ (pullUp)
// =========================

function updateSnapping(dt) {
  if (autoClosing) return;

  Object.values(characterStates).forEach((state) => {
    state.steps.forEach((step) => {
      if (!step.isSnapping) return;
      const cfg = step.config;

      if (cfg.type !== 'pullUp' && cfg.type) return;
      if (step.snapTarget == null) {
        step.isSnapping = false;
        return;
      }

      const target = step.snapTarget;

      const SNAP_SPEED = IS_MOBILE ? 7.0 : 4.0;

      const dir = target > step.progress ? 1 : -1;
      let newProg = step.progress + dir * SNAP_SPEED * dt;

      if ((dir > 0 && newProg >= target) || (dir < 0 && newProg <= target)) {
        newProg = target;
        step.isSnapping = false;
        step.snapTarget = null;
      }

      step.progress = THREE.MathUtils.clamp(newProg, 0, 1);
      applyStepTransform(step);
    });
  });
}

// =========================
//  ANIM ROTATION decor2 / decor2bis
// =========================

function updateDecorFlip(dt) {
  if (!activeCharacterName) return;

  const state = characterStates[activeCharacterName];
  if (!state || !state.decorFlipAnim) return;

  const anim = state.decorFlipAnim;

  // Avancement global de l’anim (0 → 1)
  anim.elapsed += dt;
  const t = Math.min(anim.elapsed / anim.duration, 1);

  const lerp = (a, b, tt) => a + (b - a) * tt;
  const isOpening = anim.isOpening;

  // On découpe l’animation en 2 phases :
  // - OUVERTURE :   0–0.8 = rotation+scale, 0.8–1 = déplacement X
  // - FERMETURE :   0–0.2 = déplacement X,  0.2–1 = rotation+scale
  const ROT_PHASE_OPEN = 0.8;
  const POS_PHASE_CLOSE = 0.2;

  let tRot = 0;
  let tPos = 0;

  if (isOpening) {
    // OUVERTURE : d’abord rotation+scale, puis translation
    if (t <= ROT_PHASE_OPEN) {
      tRot = t / ROT_PHASE_OPEN;       // 0 → 1
      tPos = 0;
    } else {
      tRot = 1;
      tPos = (t - ROT_PHASE_OPEN) / (1 - ROT_PHASE_OPEN); // 0 → 1 sur la fin
    }
  } else {
    // FERMETURE : d’abord translation, puis rotation+scale
    if (t <= POS_PHASE_CLOSE) {
      tPos = t / POS_PHASE_CLOSE;      // 0 → 1
      tRot = 0;
    } else {
      tPos = 1;
      tRot = (t - POS_PHASE_CLOSE) / (1 - POS_PHASE_CLOSE); // 0 → 1 sur la fin
    }
  }

  // sécurité
  tRot = Math.max(0, Math.min(1, tRot));
  tPos = Math.max(0, Math.min(1, tPos));

  // ===== ROTATIONS (pilotées par tRot) =====
  if (anim.decor2) {
    anim.decor2.rotation.z = lerp(
      anim.startRot2,
      anim.startRot2 + anim.deltaRot2,
      tRot
    );
  }
  if (anim.decor2bis) {
    anim.decor2bis.rotation.z = lerp(
      anim.startRot2bis,
      anim.startRot2bis + anim.deltaRot2bis,
      tRot
    );
  }
  if (anim.leftCurtain) {
    anim.leftCurtain.rotation.z = lerp(
      anim.startRotLeft,
      anim.startRotLeft + anim.deltaRotLeft,
      tRot
    );
  }
  if (anim.rightCurtain) {
    anim.rightCurtain.rotation.z = lerp(
      anim.startRotRight,
      anim.startRotRight + anim.deltaRotRight,
      tRot
    );
  }

  // ===== SCALE X (aussi piloté par tRot) =====
  if (anim.decor2) {
    anim.decor2.scale.x = lerp(
      anim.startScale2,
      anim.targetScale2,
      tRot
    );
  }
  if (anim.decor2bis) {
    anim.decor2bis.scale.x = lerp(
      anim.startScale2bis,
      anim.targetScale2bis,
      tRot
    );
  }
  if (anim.leftCurtain) {
    anim.leftCurtain.scale.x = lerp(
      anim.startScaleLeft,
      anim.targetScaleLeft,
      tRot
    );
  }
  if (anim.rightCurtain) {
    anim.rightCurtain.scale.x = lerp(
      anim.startScaleRight,
      anim.targetScaleRight,
      tRot
    );
  }

  // ===== POSITION X (décalage latéral, piloté par tPos) =====
  if (anim.decor2) {
    anim.decor2.position.x = lerp(
      anim.startPos2,
      anim.targetPos2,
      tPos
    );
  }
  if (anim.decor2bis) {
    anim.decor2bis.position.x = lerp(
      anim.startPos2bis,
      anim.targetPos2bis,
      tPos
    );
  }
  if (anim.leftCurtain) {
    anim.leftCurtain.position.x = lerp(
      anim.startPosLeft,
      anim.targetPosLeft,
      tPos
    );
  }
  if (anim.rightCurtain) {
    anim.rightCurtain.position.x = lerp(
      anim.startPosRight,
      anim.targetPosRight,
      tPos
    );
  }
    // ===== COUPOLE : mouvement vertical pendant la phase de rotation =====
  if (anim.coupole) {
    anim.coupole.position.y = lerp(
      anim.startCoupoleY,
      anim.targetCoupoleY,
      tRot   // elle suit la phase de rotation, pas la translation
    );
  }


  // ===== FIN D'ANIM =====
  if (t >= 1) {
    // On verrouille les valeurs finales pour éviter les flottants
    if (anim.decor2) {
      anim.decor2.scale.x    = anim.targetScale2;
      anim.decor2.position.x = anim.targetPos2;
    }
    if (anim.decor2bis) {
      anim.decor2bis.scale.x    = anim.targetScale2bis;
      anim.decor2bis.position.x = anim.targetPos2bis;
    }
    if (anim.leftCurtain) {
      anim.leftCurtain.scale.x    = anim.targetScaleLeft;
      anim.leftCurtain.position.x = anim.targetPosLeft;
    }
    if (anim.rightCurtain) {
      anim.rightCurtain.scale.x    = anim.targetScaleRight;
      anim.rightCurtain.position.x = anim.targetPosRight;
    }
     if (anim.coupole) {
      anim.coupole.position.y = anim.targetCoupoleY;
    }

    // état logique (ouvert/fermé)
    state.decorFlipped = anim.isOpening;
    state.decorFlipAnim = null;

    // cas spécial : rembobinage auto lors d’un changement de personnage
    if (autoClosing) {
      state.decorFlipped = false;

      const decor2    = anim.decor2    || findMeshByNameFlexible('decor2');
      const decor2bis = anim.decor2bis || findMeshByNameFlexible('decor2bis');

      if (decor2) {
        setPlaneSprite(decor2, 'images/decorAnime.png', 8, 8);
      }
      if (decor2bis) {
        setPlaneSprite(decor2bis, 'images/decorAnime.png', 8, 8);
      }
    }
  }
}

// =========================
//  FIN DE REMBOBINAGE
// =========================

function finishAutoClosingForCharacter(charName, appState) {
  const state = characterStates[charName];
  if (state) {
    state.steps.forEach((step) => {
      const cfg = step.config;
      ensureStepMesh(step);

      step.progress = 0;
      step.curtainRewindStarted = false;
      step.curtainDragStarted = false;
      step.isSnapping = false;
      step.snapTarget = null;
      step.isAnimated = false;
      applyStepTransform(step);

      if (cfg.type === 'curtain' && cfg.staticSprite && step.mesh) {
        setPlaneSprite(
          step.mesh,
          cfg.staticSprite,
          cfg.staticFrames || 1,
          cfg.staticFps || 0
        );
      } else {
        setStepSprite(step, false);
      }
    });

 // reset complet du gate décor (utile quand on change de personnage)
state.decorGateActive = false;
state.decorFlipped = false;
state.decorFlipAnim = null;

const decor2 = findMeshByNameFlexible('decor2');
const decor2bis = findMeshByNameFlexible('decor2bis');

// on remet les battants dans leur orientation "fermée" d'origine
if (decor2) {
  if (state.decorClosedRot2 != null) {
    decor2.rotation.z = state.decorClosedRot2;
  }
  setPlaneSprite(decor2, 'images/face.png', 1, 0);
}
if (decor2bis) {
  if (state.decorClosedRot2bis != null) {
    decor2bis.rotation.z = state.decorClosedRot2bis;
  }
  setPlaneSprite(decor2bis, 'images/face.png', 1, 0);
}
  }

  autoClosing = false;
  autoClosingCharacterName = null;

  if (appState && appState.cameraSwitchPending) {
    appState.decorClosingDoneForSwitch = true;
  }

  if (pendingCharacterName) {
    activeCharacterName = pendingCharacterName;
    characterJustActivatedName = pendingCharacterName;
    pendingCharacterName = null;
  } else {
    activeCharacterName = null;
  }
}

// =========================
//  UPDATE GLOBAL
// =========================

export function updateInteractions(deltaMs, appState) {
  const dt = (deltaMs || 0) / 1000;

  if (characterJustActivatedName) {
    initSequenceForCharacter(characterJustActivatedName);
    characterJustActivatedName = null;
  }

  if (autoClosing && autoClosingCharacterName) {
    const charName = autoClosingCharacterName;
    const state = characterStates[charName];

    if (state) {
      let anyClosing = false;

      if (charName === 'student') {
        const plante2 = state.steps.find((s) => s.config.id === 'plante2');
        const grasse1 = state.steps.find((s) => s.config.id === 'grasse1');
        const rideau =
          state.steps.find((s) => s.config.id === 'rideau') ||
          state.steps.find((s) => s.config.type === 'curtain');

        // 1) Plante2
        if (plante2 && plante2.progress > 0.001) {
          plante2.progress -= currentAutoCloseSpeed * dt;
          if (plante2.progress < 0) plante2.progress = 0;
          applyStepTransform(plante2);
          anyClosing = true;
        }
        // 2) Grasse1
        else if (grasse1 && grasse1.progress > 0.001) {
          grasse1.progress -= currentAutoCloseSpeed * dt;
          if (grasse1.progress < 0) grasse1.progress = 0;
          applyStepTransform(grasse1);
          anyClosing = true;
        }
        // 3) Décor (battants)
        else if (state.decorFlipped || state.decorFlipAnim) {
          if (!state.decorFlipAnim && state.decorFlipped) {
            const decor2 = findMeshByNameFlexible('decor2');
            const decor2bis = findMeshByNameFlexible('decor2bis');
            startDecorFlipAnimation(state, decor2, decor2bis, Math.PI, -Math.PI);
          }

          if (state.decorFlipAnim) {
            anyClosing = true;
          }
        }
        // 4) Rideau
        else if (rideau && rideau.progress > 0.001) {
          const cfg = rideau.config;
          autoCloseCurtainStep(rideau, cfg, dt, currentAutoCloseSpeed);
          if (rideau.progress > 0) {
            anyClosing = true;
          }
        }

        if (!anyClosing) {
          finishAutoClosingForCharacter(charName, appState);
        }
      } else {
        const closingStep = getLastClosableStep(state.steps, 0.001);
        if (closingStep && closingStep.progress > 0) {
          const cfg = closingStep.config;

          if (cfg.type === 'curtain') {
            autoCloseCurtainStep(closingStep, cfg, dt, currentAutoCloseSpeed);
          } else {
            closingStep.progress -= currentAutoCloseSpeed * dt;
            if (closingStep.progress < 0) closingStep.progress = 0;
            applyStepTransform(closingStep);
          }
        } else {
          finishAutoClosingForCharacter(charName, appState);
        }
      }
    } else {
      finishAutoClosingForCharacter(charName, appState);
    }
  }

  updateSnapping(dt);
  updateStepAnimations();
  updateDecorFlip(dt);
}
