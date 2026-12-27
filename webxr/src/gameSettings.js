// Shared settings, location selector, sound toggle, and surf/barrel telemetry.

export const LOCATIONS = [
  { id: 'breakwater', name: 'Breakwater Bay (NZ)', shortName: 'Breakwater Bay' },
  { id: 'sf_reef', name: 'SF Outer Reef (CA)', shortName: 'SF Outer Reef' },
];

export const WAVE_PRESETS = [
  { name: 'Mellow (1.6m)', scale: 0.72, barrelIntensity: 0.0 },
  { name: 'Clean Point (2.2m)', scale: 1.0, barrelIntensity: 0.0 },
  { name: 'Green Room (3.0m)', scale: 1.35, barrelIntensity: 1.0 },
  { name: 'Pipeline (3.8m)', scale: 1.70, barrelIntensity: 1.32 },
];

export class GameSettings {
  constructor() {
    this.locationIndex = 0; // 0 = Breakwater Bay (NZ), 1 = SF Outer Reef (CA)
    this.wavePresetIndex = 1; // Clean Point (2.2m) default; switch to Green Room/Pipeline for barrels!
    // +1.0 = Right-hander (peels to surfer's right, -X when facing shore +Z)
    this.breakDirection = 1.0;
    this.carveSensitivity = 1.0;
    this.horizonTiltFactor = 0.0;
    this.hapticsEnabled = true;
    this.soundEnabled = true;

    // Live session telemetry
    this.rideState = 'OUT BACK';
    this.boardSpeedMps = 0.0;
    this.currentRideTime = 0.0;
    this.bestRideTime = 0.0;
    this.currentRideDistance = 0.0;
    this.bestRideDistance = 0.0;
    this.currentTubeTime = 0.0;
    this.bestTubeTime = 0.0;
    this.tubesCompleted = 0;
    this.isInBarrel = false;
    this.topSpeedMps = 0.0;
    this.wavesCaught = 0;
    this.balanceStability = 1.0;
    this.nextWaveEta = 0.0;
    this.isVrActive = false;

    this._listeners = new Set();
  }

  onChange(fn) {
    this._listeners.add(fn);
  }

  _emitChange() {
    for (const fn of this._listeners) fn();
  }

  getLocation() {
    return LOCATIONS[this.locationIndex];
  }

  getLocationId() {
    return LOCATIONS[this.locationIndex].id;
  }

  getLocationName() {
    return LOCATIONS[this.locationIndex].name;
  }

  isOuterReef() {
    return this.getLocationId() === 'sf_reef';
  }

  cycleLocation() {
    this.locationIndex = (this.locationIndex + 1) % LOCATIONS.length;
    this._emitChange();
  }

  setLocationById(id) {
    const idx = LOCATIONS.findIndex((loc) => loc.id === id);
    if (idx !== -1 && idx !== this.locationIndex) {
      this.locationIndex = idx;
      this._emitChange();
    }
  }

  getWaveHeightScale() {
    return WAVE_PRESETS[this.wavePresetIndex].scale;
  }

  getBarrelIntensity() {
    // SF Outer Reef is a big rolling open-ocean swell with light top-down peeling foam (no barrels)
    if (this.isOuterReef()) return 0.0;
    return WAVE_PRESETS[this.wavePresetIndex].barrelIntensity;
  }

  getWavePresetName() {
    return WAVE_PRESETS[this.wavePresetIndex].name;
  }

  cycleWavePreset() {
    this.wavePresetIndex = (this.wavePresetIndex + 1) % WAVE_PRESETS.length;
    this._emitChange();
  }

  toggleBreakDirection() {
    this.breakDirection = -this.breakDirection;
    this._emitChange();
  }

  cycleCarveSensitivity() {
    if (this.carveSensitivity < 0.85) this.carveSensitivity = 1.0;
    else if (this.carveSensitivity < 1.25) this.carveSensitivity = 1.4;
    else this.carveSensitivity = 0.65;
    this._emitChange();
  }

  cycleHorizonTilt() {
    if (this.horizonTiltFactor < 0.05) this.horizonTiltFactor = 0.15;
    else if (this.horizonTiltFactor < 0.25) this.horizonTiltFactor = 0.30;
    else this.horizonTiltFactor = 0.0;
    this._emitChange();
  }

  toggleSound() {
    this.soundEnabled = !this.soundEnabled;
    this._emitChange();
  }

  recordTubeFinished() {
    if (this.currentTubeTime > 0.35) {
      this.tubesCompleted += 1;
      if (this.currentTubeTime > this.bestTubeTime) {
        this.bestTubeTime = this.currentTubeTime;
      }
    }
    this.currentTubeTime = 0.0;
    this.isInBarrel = false;
  }

  recordRideFinished() {
    if (this.currentRideTime > this.bestRideTime) {
      this.bestRideTime = this.currentRideTime;
    }
    if (this.currentRideDistance > this.bestRideDistance) {
      this.bestRideDistance = this.currentRideDistance;
    }
    this.recordTubeFinished();
    this.currentRideTime = 0.0;
    this.currentRideDistance = 0.0;
  }
}
