import * as THREE from 'three';
import { createInkMaterial } from './inkMaterial.js';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Pure Arms-vs-Horizon WebXR Surfer Rig for Meta Quest 2:
 * - Spread your arms out like a surfer; lifting/lowering your left vs. right hand
 *   relative to the flat world horizon carves smoothly left and right on the wave!
 * - Zero head-lean steering: look around freely at the lighthouse, wave lip, and gulls.
 * - Horizon-locked camera by default (optional tilt comfort slider in Settings).
 */
export class XRSupRig {
  constructor(renderer, camera, supBoard, boardHud, settings) {
    this.renderer = renderer;
    this.camera = camera;
    this.supBoard = supBoard;
    this.boardHud = boardHud;
    this.settings = settings;

    this.originGroup = new THREE.Group();
    this.originGroup.add(camera);

    this.camera.position.set(0, 1.66, 0.14);
    this._desktopYawOffset = 0.0;
    this._desktopPitch = -0.14;
    this._dragging = false;
    this.touchCarveInput = 0.0;
    this._lookTouchId = null;
    this._lastTouchX = 0;
    this._lastTouchY = 0;
    this.keys = {};

    this._leftCtrl = null;
    this._rightCtrl = null;
    this._leftSource = null;
    this._rightSource = null;
    this._prevButtons = { a: false, menu: false };
    this._menuStickCooldown = 0.0;
    this._stallHapticAccum = 0.0;

    this._setupXRControllers();
    this._setupDesktopInput();
    this.syncToBoard(1.0);
  }

  _setupXRControllers() {
    const gloveGeo = new THREE.IcosahedronGeometry(0.052, 1);
    const gloveMat = createInkMaterial({
      washColor: 0xe6e2d3,
      lightColor: 0xfaf8f0,
      inkColor: 0x0c3c47,
      washOpacity: 0.76,
      tone: 0.86,
      dotScale: 2.2,
      outline: 0.94,
      hatch: 0.40,
    });
    const bandGeo = new THREE.TorusGeometry(0.055, 0.010, 6, 16);
    const bandMat = createInkMaterial({
      washColor: 0xc9342c,
      lightColor: 0xf26d61,
      inkColor: 0x5c110d,
      washOpacity: 0.88,
      tone: 0.70,
      dotScale: 2.1,
      outline: 0.95,
      hatch: 0.45,
    });

    for (let i = 0; i < 2; i++) {
      const grip = this.renderer.xr.getControllerGrip(i);
      const glove = new THREE.Mesh(gloveGeo, gloveMat);
      const band = new THREE.Mesh(bandGeo, bandMat);
      band.rotation.x = Math.PI * 0.5;
      grip.add(glove, band);
      this.originGroup.add(grip);

      const ctrl = this.renderer.xr.getController(i);
      ctrl.addEventListener('connected', (e) => {
        const src = e.data;
        if (src.handedness === 'left') {
          this._leftCtrl = grip;
          this._leftSource = src;
        } else if (src.handedness === 'right') {
          this._rightCtrl = grip;
          this._rightSource = src;
        }
      });
      ctrl.addEventListener('disconnected', (e) => {
        const src = e.data;
        if (src && src.handedness === 'left') {
          this._leftCtrl = null;
          this._leftSource = null;
        } else if (src && src.handedness === 'right') {
          this._rightCtrl = null;
          this._rightSource = null;
        }
      });
      this.originGroup.add(ctrl);
    }

    this.renderer.xr.addEventListener('sessionstart', () => {
      if (this.settings) this.settings.isVrActive = true;
    });
    this.renderer.xr.addEventListener('sessionend', () => {
      if (this.settings) this.settings.isVrActive = false;
      this.camera.position.set(0, 1.66, 0.14);
    });
  }

  _setupDesktopInput() {
    window.addEventListener('keydown', (e) => {
      this.keys[e.code] = true;
      if (e.repeat) return;
      if (e.code === 'KeyR' && this.supBoard) this.supBoard.resetToLineup();
      else if (e.code === 'KeyM' && this.boardHud) this.boardHud.toggleMenu();
      else if (e.code === 'KeyN' && this.settings) this.settings.toggleSound();
      else if (e.code === 'KeyL' && this.settings) this.settings.cycleLocation();
      else if (this.settings) {
        if (e.code === 'Digit1') this.settings.cycleWavePreset();
        else if (e.code === 'Digit2') this.settings.toggleBreakDirection();
        else if (e.code === 'Digit3') this.settings.cycleCarveSensitivity();
        else if (e.code === 'Digit4') this.settings.cycleHorizonTilt();
      }
    });
    window.addEventListener('keyup', (e) => {
      this.keys[e.code] = false;
    });
    window.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('mousedown', (e) => {
      if (e.button === 2) this._dragging = true;
    });
    window.addEventListener('mouseup', (e) => {
      if (e.button === 2) this._dragging = false;
    });
    window.addEventListener('mousemove', (e) => {
      if (!this._dragging || this.renderer.xr.isPresenting) return;
      this._desktopYawOffset = clamp(this._desktopYawOffset - e.movementX * 0.004, -1.55, 1.55);
      this._desktopPitch = clamp(this._desktopPitch - e.movementY * 0.004, -0.75, 0.55);
    });

    // Tablet / touch look-around on the 3D canvas
    const dom = this.renderer.domElement;
    dom.addEventListener('touchstart', (e) => {
      if (this.renderer.xr.isPresenting || this._lookTouchId !== null) return;
      const t = e.changedTouches[0];
      if (!t) return;
      this._lookTouchId = t.identifier;
      this._lastTouchX = t.clientX;
      this._lastTouchY = t.clientY;
    }, { passive: true });

    dom.addEventListener('touchmove', (e) => {
      if (this.renderer.xr.isPresenting || this._lookTouchId === null) return;
      for (const t of e.changedTouches) {
        if (t.identifier === this._lookTouchId) {
          const dx = t.clientX - this._lastTouchX;
          const dy = t.clientY - this._lastTouchY;
          this._lastTouchX = t.clientX;
          this._lastTouchY = t.clientY;
          this._desktopYawOffset = clamp(this._desktopYawOffset - dx * 0.0045, -1.55, 1.55);
          this._desktopPitch = clamp(this._desktopPitch - dy * 0.0045, -0.75, 0.55);
          break;
        }
      }
    }, { passive: true });

    const clearLookTouch = (e) => {
      for (const t of e.changedTouches) {
        if (t.identifier === this._lookTouchId) {
          this._lookTouchId = null;
          break;
        }
      }
    };
    dom.addEventListener('touchend', clearLookTouch, { passive: true });
    dom.addEventListener('touchcancel', clearLookTouch, { passive: true });
  }

  pulseBothHaptics(intensity, durationMs) {
    if (!this.settings || !this.settings.hapticsEnabled) return;
    for (const src of [this._leftSource, this._rightSource]) {
      const gp = src && src.gamepad;
      if (gp && gp.hapticActuators && gp.hapticActuators.length > 0) {
        gp.hapticActuators[0].pulse(clamp(intensity, 0.0, 1.0), durationMs);
      }
    }
  }

  pulseHandHaptic(handedness, intensity, durationMs) {
    if (!this.settings || !this.settings.hapticsEnabled) return;
    const src = handedness === 'left' ? this._leftSource : this._rightSource;
    const gp = src && src.gamepad;
    if (gp && gp.hapticActuators && gp.hapticActuators.length > 0) {
      gp.hapticActuators[0].pulse(clamp(intensity, 0.0, 1.0), durationMs);
    }
  }

  syncToBoard(delta) {
    if (!this.supBoard) return;
    this.originGroup.position.set(
      this.supBoard.position.x,
      this.supBoard.position.y + 0.065,
      this.supBoard.position.z
    );

    const tiltK = this.settings ? this.settings.horizonTiltFactor : 0.0;
    const targetPitch = this.supBoard.visualPitch * tiltK;
    const targetRoll = this.supBoard.visualRoll * tiltK;
    const smooth = clamp(delta * 18.0, 0.0, 1.0);

    this.originGroup.rotation.order = 'YXZ';
    this.originGroup.rotation.y = this.supBoard.yaw;
    this.originGroup.rotation.x = lerp(this.originGroup.rotation.x, targetPitch, smooth);
    this.originGroup.rotation.z = lerp(this.originGroup.rotation.z, targetRoll, smooth);
    this.originGroup.updateMatrixWorld(true);
  }

  step(delta) {
    if (!this.supBoard) return;
    this.syncToBoard(delta);

    if (this.renderer.xr.isPresenting) {
      this._processVRArmHorizonSteering(delta);
    } else {
      this._processDesktopControls(delta);
    }
  }

  _processVRArmHorizonSteering(delta) {
    // Pure hand-height-vs-horizon steering:
    // Spread arms out; lower right hand / raise left hand -> carve RIGHT (+1)
    // Lower left hand / raise right hand -> carve LEFT (-1)
    let targetCarve = 0.0;
    let spreadNorm = 0.7;

    if (this._leftCtrl && this._rightCtrl) {
      const lPos = new THREE.Vector3();
      const rPos = new THREE.Vector3();
      this._leftCtrl.getWorldPosition(lPos);
      this._rightCtrl.getWorldPosition(rPos);

      const horizSpan = Math.hypot(lPos.x - rPos.x, lPos.z - rPos.z);
      spreadNorm = clamp((horizSpan - 0.35) / 0.90, 0.0, 1.0);

      // Height difference normalized by arm span (angle relative to flat horizon)
      const dy = lPos.y - rPos.y; // > 0 when right hand is lower than left hand
      const rawTilt = dy / Math.max(horizSpan, 0.55);

      // Smooth deadzone (0.08) so level arms glide cleanly straight
      const deadzone = 0.08;
      const mag = Math.abs(rawTilt);
      if (mag > deadzone) {
        targetCarve = clamp((mag - deadzone) / 0.52, 0.0, 1.0) * Math.sign(rawTilt);
      }
    }

    const alpha = 1.0 - Math.exp(-12.0 * delta);
    this.supBoard.armCarveInput = lerp(this.supBoard.armCarveInput, targetCarve, alpha);
    this.supBoard.armSpreadFactor = lerp(this.supBoard.armSpreadFactor, spreadNorm, alpha);

    // Controller buttons: A/X reset out the back (or confirm menu), Left Stick Click toggles settings
    const lGp = this._leftSource && this._leftSource.gamepad;
    const rGp = this._rightSource && this._rightSource.gamepad;

    const aDown = Boolean((rGp && rGp.buttons[4]?.pressed) || (lGp && lGp.buttons[4]?.pressed));
    const menuDown = Boolean(lGp && lGp.buttons[3]?.pressed);

    if (aDown && !this._prevButtons.a) {
      if (this.boardHud && this.boardHud.menuOpen) this.boardHud.activateSelectedOption();
      else this.supBoard.resetToLineup();
    }
    if (menuDown && !this._prevButtons.menu && this.boardHud) {
      this.boardHud.toggleMenu();
    }
    this._prevButtons.a = aDown;
    this._prevButtons.menu = menuDown;

    const rx = rGp && rGp.axes.length >= 4 ? rGp.axes[2] : 0;
    const ry = rGp && rGp.axes.length >= 4 ? rGp.axes[3] : 0;
    const lx = lGp && lGp.axes.length >= 4 ? lGp.axes[2] : 0;
    const ly = lGp && lGp.axes.length >= 4 ? lGp.axes[3] : 0;

    // Universal xr-standard analog index triggers (buttons[0]):
    // Left Trigger = Tail Stall (brake to hold the barrel pocket)
    // Right Trigger = Front-Foot Trim (tuck & accelerate down the line)
    const readAnalogTrigger = (gp) => {
      const btn = gp && gp.buttons && gp.buttons[0];
      if (!btn) return 0.0;
      const val = typeof btn.value === 'number' ? btn.value : (btn.pressed ? 1.0 : 0.0);
      return val > 0.06 ? clamp((val - 0.06) / 0.94, 0.0, 1.0) : 0.0;
    };

    const trigAlpha = 1.0 - Math.exp(-14.0 * delta);

    if (this.boardHud && this.boardHud.menuOpen) {
      this._menuStickCooldown = Math.max(0.0, this._menuStickCooldown - delta);
      if (this._menuStickCooldown <= 0.0) {
        if (ry < -0.55 || ly < -0.55) {
          this.boardHud.moveSelection(-1);
          this._menuStickCooldown = 0.24;
        } else if (ry > 0.55 || ly > 0.55) {
          this.boardHud.moveSelection(1);
          this._menuStickCooldown = 0.24;
        } else if (Math.abs(rx) > 0.65 || Math.abs(lx) > 0.65) {
          this.boardHud.activateSelectedOption();
          this._menuStickCooldown = 0.28;
        }
      }
      this.supBoard.assistYawInput = 0.0;
      this.supBoard.stallInput = lerp(this.supBoard.stallInput, 0.0, trigAlpha);
      this.supBoard.trimInput = lerp(this.supBoard.trimInput, 0.0, trigAlpha);
    } else {
      const sx = Math.abs(rx) > Math.abs(lx) ? rx : lx;
      this.supBoard.assistYawInput = Math.abs(sx) > 0.22 ? sx : 0.0;

      const targetStall = readAnalogTrigger(lGp);
      const targetTrim = readAnalogTrigger(rGp);
      this.supBoard.stallInput = lerp(this.supBoard.stallInput, targetStall, trigAlpha);
      this.supBoard.trimInput = lerp(this.supBoard.trimInput, targetTrim, trigAlpha);

      // Gentle haptic drag rumble in the left controller when sinking the tail to stall
      if (this.supBoard.stallInput > 0.12 && !this.supBoard.isWaitingOutBack && !this.supBoard.isWipedOut) {
        this._stallHapticAccum += delta;
        if (this._stallHapticAccum >= 0.085) {
          this._stallHapticAccum = 0.0;
          const spdFactor = clamp(this.supBoard.velocity.length() / 10.0, 0.25, 1.0);
          this.pulseHandHaptic('left', this.supBoard.stallInput * spdFactor * 0.26, 45);
        }
      } else {
        this._stallHapticAccum = 0.0;
      }
    }
  }

  _processDesktopControls(delta) {
    const keyCarve = (this.keys['KeyD'] ? 1 : 0) - (this.keys['KeyA'] ? 1 : 0);
    const targetCarve = clamp(keyCarve + this.touchCarveInput, -1.0, 1.0);
    const targetStall = (this.keys['KeyS'] || this.keys['ArrowDown']) ? 1.0 : 0.0;
    const targetTrim = (this.keys['KeyW'] || this.keys['ArrowUp']) ? 1.0 : 0.0;

    const smooth = clamp(delta * 10.0, 0, 1);
    this.supBoard.armCarveInput = lerp(this.supBoard.armCarveInput, targetCarve, smooth);
    this.supBoard.stallInput = lerp(this.supBoard.stallInput, targetStall, smooth);
    this.supBoard.trimInput = lerp(this.supBoard.trimInput, targetTrim, smooth);
    this.supBoard.armSpreadFactor = 0.9;
    this.supBoard.assistYawInput = 0.0;

    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.set(this._desktopPitch, this._desktopYawOffset, 0);
  }
}
