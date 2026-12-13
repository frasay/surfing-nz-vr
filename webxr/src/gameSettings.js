// Shared settings, Day/Malibu Sunset time-of-day toggle, sound toggle, and surf/barrel telemetry.

export const WAVE_PRESETS = [
  { name: 'Mellow (1.6m)', scale: 0.72, barrelIntensity: 0.0 },
  { name: 'Clean Point (2.2m)', scale: 1.0, barrelIntensity: 0.0 },
  { name: 'Green Room (3.0m)', scale: 1.35, barrelIntensity: 1.15 },
];

export const TIMES_OF_DAY = [
  { id: 'day', name: 'Daylight', shortName: 'Daylight' },
  { id: 'sunset', name: 'Malibu Sunset', shortName: 'Malibu Sunset' },
];

export class GameSettings {
  constructor() {
    this.timeOfDayIndex = 0; // 0 = Daylight, 1 = Malibu Sunset
    this.wavePresetIndex = 1; // Clean Point (2.2m) default; switch to Green Room (3.0m) for barrels!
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

  getTimeOfDay() {
    return TIMES_OF_DAY[this.timeOfDayIndex];
  }

  isSunset() {
    return this.getTimeOfDay().id === 'sunset';
  }

  setTimeOfDayById(id) {
    const idx = TIMES_OF_DAY.findIndex((t) => t.id === id);
    if (idx >= 0 && idx !== this.timeOfDayIndex) {
      this.timeOfDayIndex = idx;
      this._emitChange();
    }
  }

  cycleTimeOfDay() {
    this.timeOfDayIndex = (this.timeOfDayIndex + 1) % TIMES_OF_DAY.length;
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
