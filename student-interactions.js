// student-interactions.js
// Logique spécifique au rideau (personnage "student")

import {
  setPlaneSprite,
  setPlaneSpriteFrame,
  getScenePlaneMeshByName
} from './scenePlanes.js';


/**
 * Initialisation du step "rideau" quand un personnage
 * avec type === "curtain" devient actif.
 */
export function initCurtainStep(step, cfg) {
  if (!step.mesh) return;

  // Activation du perso → rideau au repos sur spritesheetB (pré-anim)
  if (cfg.preSprite) {
    setPlaneSprite(
      step.mesh,
      cfg.preSprite,
      cfg.preFrames || 8,
      cfg.preFps || 8
    );
    step.isAnimated = true;
  } else if (cfg.staticSprite) {
    // fallback rideau.png
    setPlaneSprite(
      step.mesh,
      cfg.staticSprite,
      cfg.staticFrames || 1,
      cfg.staticFps || 0
    );
    step.isAnimated = false;
  }

  step.curtainRewindStarted = false;
  step.curtainDragStarted = false;
}

/**
 * Drag sur le rideau : passage spritesheetB → spritesheetR
 * et frame pilotée par progress.
 */
export function handleCurtainDragMove(step, cfg, dragStartProgress) {
  if (!step.mesh) return;

  // Dès qu'on commence vraiment à bouger, on bascule spritesheetB → spritesheetR
  if (
    !step.curtainDragStarted &&
    Math.abs(step.progress - dragStartProgress) > 0.001
  ) {
    if (cfg.animSprite) {
      setPlaneSprite(
        step.mesh,
        cfg.animSprite,
        cfg.animFrames || 20,
        0 // fps=0 : pas d'anim auto
      );
      step.isAnimated = true;
      step.curtainDragStarted = true;
    }
  }

  // frames de spritesheetR pilotées par le drag (dans les deux sens)
  if (step.curtainDragStarted && cfg.animFrames) {
    const frame = step.progress * (cfg.animFrames - 1);
    setPlaneSpriteFrame(step.mesh, frame);
  }
}

/**
 * PointerUp sur un rideau "student" :
 * si progress ≈ 0, retour à spritesheetB (pré-anim de fond).
 */
export function handleCurtainPointerUp(step, cfg, activeCharacterName, autoClosing) {
  if (
    activeCharacterName === 'student' &&
    !autoClosing &&
    step.progress <= 0.001 &&
    cfg.preSprite &&
    step.mesh
  ) {
    // retour à spritesheetB animée
    setPlaneSprite(
      step.mesh,
      cfg.preSprite,
      cfg.preFrames || 8,
      cfg.preFps || 8
    );
    step.isAnimated = true;
    step.curtainDragStarted = false;
  }
}

/**
 * Update des animations côté rideau :
 * - gère le passage en rideauEnd quand progress ~ 1.
 */
/**
 * Update des animations côté rideau :
 * - gère l'état "rideau fermé" :
 *   - rideau principal → transparent
 *   - rideaug / rideaud → rideauEnd
 * - remet les côtés en transparent dès que le rideau n'est plus complètement fermé.
 */
// student-interactions.js

export function updateCurtainAnimations(step, cfg, autoClosing) {
  if (!cfg.endSprite || !step.mesh) return;

  // On récupère les deux plans de côtés par nom
  const leftCurtainMesh  = getScenePlaneMeshByName('rideaug');
  const rightCurtainMesh = getScenePlaneMeshByName('rideaud');

  // 👉 nouvelle ligne : on récupère aussi la coupole
  const coupoleMesh      = getScenePlaneMeshByName('coupole');

  const fullyClosed = step.progress >= 0.98;

  if (autoClosing) {
    // Pendant le rembobinage :
    // - le rideau principal (step.mesh) est géré par autoCloseCurtainStep
    // - on ne s'occupe que des côtés :
    //   * si le rideau est encore "quasi fermé" → rideauEnd
    //   * sinon → transparent
    if (leftCurtainMesh) {
      if (fullyClosed) {
        setPlaneSprite(leftCurtainMesh, cfg.endSprite, 1, 0);
      } else {
        setPlaneSprite(leftCurtainMesh, 'images/transparent.png', 1, 0);
      }
    }
    if (rightCurtainMesh) {
      if (fullyClosed) {
        setPlaneSprite(rightCurtainMesh, cfg.endSprite, 1, 0);
      } else {
        setPlaneSprite(rightCurtainMesh, 'images/transparent.png', 1, 0);
      }
    }

    // 👉 cohérent aussi pendant le rembobinage :
    if (coupoleMesh) {
      if (fullyClosed) {
        setPlaneSprite(coupoleMesh, 'images/coupole.png', 1, 0);
      } else {
        setPlaneSprite(coupoleMesh, 'images/transparent.png', 1, 0);
      }
    }

    return;
  }

  // Comportement normal (hors rembobinage auto)
  if (fullyClosed) {
    // 1) rideau principal → transparent
    setPlaneSprite(step.mesh, 'images/transparent.png', 1, 0);
    step.isAnimated = false;
    step.curtainDragStarted = false;

    // 2) les deux côtés prennent l'image finale rideauEnd
    if (leftCurtainMesh) {
      setPlaneSprite(leftCurtainMesh, cfg.endSprite, 1, 0);
    }
    if (rightCurtainMesh) {
      setPlaneSprite(rightCurtainMesh, cfg.endSprite, 1, 0);
    }

    // 3) 👉 coupole visible quand le rideau est complètement fermé
    if (coupoleMesh) {
      setPlaneSprite(coupoleMesh, 'images/coupole.png', 1, 0);
    }
  } else {
    // Tant que le rideau n'est PAS complètement fermé,
    // les côtés restent transparents.
    if (leftCurtainMesh) {
      setPlaneSprite(leftCurtainMesh, 'images/transparent.png', 1, 0);
    }
    if (rightCurtainMesh) {
      setPlaneSprite(rightCurtainMesh, 'images/transparent.png', 1, 0);
    }

    // 👉 et la coupole redevient transparente pendant la ré-ouverture
    if (coupoleMesh) {
      setPlaneSprite(coupoleMesh, 'images/transparent.png', 1, 0);
    }
  }
}



/**
 * Rembobinage automatique du rideau pendant un changement de personnage.
 * Fait défiler spritesheetR à l'envers jusqu'à progress = 0.
 */
export function autoCloseCurtainStep(step, cfg, dt, autoCloseSpeed) {
  if (!step.mesh || !cfg.animSprite) return;

  // Premier passage : on bascule sur spritesheetR avec la bonne frame
  if (!step.curtainRewindStarted) {
    step.curtainRewindStarted = true;

    setPlaneSprite(
      step.mesh,
      cfg.animSprite,
      cfg.animFrames || 20,
      0 // fps=0 : pas d'anim auto
    );

    const startFrame = step.progress * ((cfg.animFrames || 20) - 1);
    setPlaneSpriteFrame(step.mesh, startFrame);
    step.isAnimated = true;
  }

  // décrémente la progress
  step.progress -= autoCloseSpeed * dt;
  if (step.progress < 0) step.progress = 0;

  // frame correspondante (rembobinage visuel)
  if (cfg.animFrames) {
    const frame = step.progress * (cfg.animFrames - 1);
    setPlaneSpriteFrame(step.mesh, frame);
  }
}