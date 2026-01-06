import * as THREE from 'three';

// LoadingManager partagé pour suivre TOUTES les textures + GLB.
// Il sert à alimenter la barre de chargement avant l'apparition du bouton Start.
export const loadingManager = new THREE.LoadingManager();
