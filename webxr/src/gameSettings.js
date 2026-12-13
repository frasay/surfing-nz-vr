// Shared settings, locations, sound toggle, comfort options, and live surf/barrel telemetry.

export const WAVE_PRESETS = [
  { name: 'Mellow (1.6m)', scale: 0.72, barrelIntensity: 0.35 },
  { name: 'Clean Point (2.3m)', scale: 1.05, barrelIntensity: 0.85 },
  { name: 'Hollow Barrel (3.0m)', scale: 1.35, barrelIntensity: 1.25 },
];

export const LOCATIONS = [
  {
    id: 'breakwater',
    name: 'Breakwater Point (Day)',
    shortName: 'Breakwater (Day)',
  },
  {
    id: 'lyall_bay',
    name: 'Lyall Bay, Wellington (Sunset)',
    shortName: 'Lyall Bay Sunset',
  },
];

export class GameSettings {
  constructor() {
    this.locationIndex = 0; // 0 = Breakwater Point, 1 = Lyall Bay Sunset
    this.wavePresetIndex = 1; // Clean Point default (barrels nicely!)
    // +1.0 = Right-hander (peels to surfer's right, -X when facing shore +Z)
    this.breakDirection = 1.0;
    // Arm-tilt carving responsiveness
    this.carveSensitivity = 1.0;
    // 0.0 = Horizon-locked (highest VR comfort)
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

  setLocationById(id) {
    const idx = LOCATIONS.findIndex((l) => l.id === id);
    if (idx >= 0 && idx !== this.locationIndex) {
      this.locationIndex = idx;
      this._emitChange();
    }
  }

  cycleLocation() {
    this.locationIndex = (this.locationIndex + 1) % LOCATIONS.length;
    this._emitChange();
  }

  getWaveHeightScale() {
    return WAVE_PRESETS[this.wavePresetIndex].scale;
  }

  getBarrelIntensity() {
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
