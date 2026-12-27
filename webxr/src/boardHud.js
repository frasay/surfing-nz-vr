import * as THREE from 'three';

const MENU_ITEMS = 7;

/**
 * Diegetic 3D board-nose HUD with real-time Arms-vs-Horizon Balance Bar,
 * Tube Timer, floating toasts, and Settings Menu (Wave Size, Break Direction, Sound ON/OFF, etc.).
 */
export class BoardHud {
  constructor(supBoard, settings) {
    this.supBoard = supBoard;
    this.settings = settings;
    this.group = new THREE.Group();

    this.menuOpen = false;
    this.selectedIndex = 0;
    this._toastTimer = 0.0;
    this._hudRedrawAccum = 0.0;

    this._buildBoardPanel();
    this._buildToastPanel();
    this._buildMenuPanel();

    if (this.settings) {
      this.settings.onChange(() => this._redrawMenu());
    }
  }

  _buildBoardPanel() {
    this._hudCanvas = document.createElement('canvas');
    this._hudCanvas.width = 512;
    this._hudCanvas.height = 186;
    this._hudCtx = this._hudCanvas.getContext('2d');
    this._hudTex = new THREE.CanvasTexture(this._hudCanvas);

    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.68, 0.25),
      new THREE.MeshBasicMaterial({ map: this._hudTex, transparent: true, depthWrite: false })
    );
    mesh.rotation.x = THREE.MathUtils.degToRad(-52);
    this.group.add(mesh);
  }

  _buildToastPanel() {
    this._toastCanvas = document.createElement('canvas');
    this._toastCanvas.width = 700;
    this._toastCanvas.height = 96;
    this._toastCtx = this._toastCanvas.getContext('2d');
    this._toastTex = new THREE.CanvasTexture(this._toastCanvas);

    this._toastMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.24, 0.18),
      new THREE.MeshBasicMaterial({ map: this._toastTex, transparent: true, depthWrite: false })
    );
    this._toastMesh.position.set(0, 0.85, -0.35);
    this._toastMesh.visible = false;
    this.group.add(this._toastMesh);
  }

  _buildMenuPanel() {
    this._menuCanvas = document.createElement('canvas');
    this._menuCanvas.width = 660;
    this._menuCanvas.height = 410;
    this._menuCtx = this._menuCanvas.getContext('2d');
    this._menuTex = new THREE.CanvasTexture(this._menuCanvas);

    this._menuMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.10, 0.69),
      new THREE.MeshBasicMaterial({ map: this._menuTex, transparent: true, depthWrite: false })
    );
    this._menuMesh.position.set(0, 1.08, -0.55);
    this._menuMesh.visible = false;
    this.group.add(this._menuMesh);
    this._redrawMenu();
  }

  showToast(msg, duration = 2.6) {
    const ctx = this._toastCtx;
    ctx.clearRect(0, 0, 700, 96);
    ctx.fillStyle = 'rgba(248, 248, 243, 0.94)';
    ctx.strokeStyle = '#073b4c';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(10, 10, 680, 76, 12);
    ctx.fill();
    ctx.stroke();

    ctx.font = 'bold 26px monospace';
    ctx.fillStyle = '#073b4c';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(msg, 350, 48);
    this._toastTex.needsUpdate = true;

    this._toastMesh.visible = true;
    this._toastTimer = duration;
  }

  toggleMenu() {
    this.menuOpen = !this.menuOpen;
    this._menuMesh.visible = this.menuOpen;
    this._redrawMenu();
  }

  moveSelection(deltaIdx) {
    this.selectedIndex = ((this.selectedIndex + deltaIdx) % MENU_ITEMS + MENU_ITEMS) % MENU_ITEMS;
    this._redrawMenu();
  }

  activateSelectedOption() {
    if (!this.settings) return;
    switch (this.selectedIndex) {
      case 0: this.settings.cycleLocation(); break;
      case 1: this.settings.cycleWavePreset(); break;
      case 2: this.settings.toggleBreakDirection(); break;
      case 3: this.settings.cycleCarveSensitivity(); break;
      case 4: this.settings.cycleHorizonTilt(); break;
      case 5: this.settings.toggleSound(); break;
      case 6: this.toggleMenu(); break;
    }
    this._redrawMenu();
  }

  _redrawMenu() {
    if (!this._menuCtx || !this.settings) return;
    const ctx = this._menuCtx;
    ctx.clearRect(0, 0, 660, 410);
    ctx.fillStyle = 'rgba(248, 248, 243, 0.95)';
    ctx.strokeStyle = '#073b4c';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.roundRect(8, 8, 644, 394, 14);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#073b4c';
    ctx.font = 'bold 24px monospace';
    ctx.textAlign = 'center';
    ctx.fillText('SURF AOTEAROA VR — SETTINGS', 330, 42);

    const locStr = this.settings.getLocationName();
    const breakStr = this.settings.breakDirection > 0 ? 'Right-Hander' : 'Left-Hander';
    const carveStr = `${Math.round(this.settings.carveSensitivity * 100)}%`;
    const tiltStr = this.settings.horizonTiltFactor < 0.05 ? 'Locked 0% (Comfort)' : `${Math.round(this.settings.horizonTiltFactor * 100)}%`;
    const soundStr = this.settings.soundEnabled ? 'ON' : 'OFF (Muted)';

    const rows = [
      `Location:       ${locStr}`,
      `Wave Size:      ${this.settings.getWavePresetName()}`,
      `Point Break:    ${breakStr}`,
      `Arm Carve Sens: ${carveStr}`,
      `Horizon Tilt:   ${tiltStr}`,
      `Ocean Sound:    ${soundStr}`,
      'Close Menu',
    ];

    ctx.textAlign = 'left';
    ctx.font = 'bold 20px monospace';
    rows.forEach((row, idx) => {
      const y = 86 + idx * 40;
      if (idx === this.selectedIndex) {
        ctx.fillStyle = '#073b4c';
        ctx.fillRect(34, y - 24, 592, 33);
        ctx.fillStyle = '#f8fafc';
        ctx.fillText(`> ${row}`, 48, y);
      } else {
        ctx.fillStyle = '#18181b';
        ctx.fillText(`  ${row}`, 48, y);
      }
    });

    ctx.textAlign = 'center';
    ctx.font = '15px monospace';
    ctx.fillStyle = '#3f3f46';
    ctx.fillText('Stick: Select | A/X: Change | Keys: L Spot, 1 Wave, N Sound', 330, 384);
    this._menuTex.needsUpdate = true;
  }

  _redrawBoardHud() {
    if (!this._hudCtx || !this.settings || !this.supBoard) return;
    const ctx = this._hudCtx;
    ctx.clearRect(0, 0, 512, 186);

    ctx.fillStyle = this.settings.isInBarrel ? 'rgba(255, 245, 224, 0.94)' : 'rgba(248, 248, 243, 0.90)';
    ctx.strokeStyle = this.settings.isInBarrel ? '#b52822' : '#073b4c';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(6, 6, 500, 174, 12);
    ctx.fill();
    ctx.stroke();

    const kmh = (this.settings.boardSpeedMps * 3.6).toFixed(1);
    const stallTrimTag = this.supBoard.stallInput > 0.15
      ? ' [STALL]'
      : (this.supBoard.trimInput > 0.15 ? ' [TRIM]' : '');

    ctx.textAlign = 'center';
    ctx.font = 'bold 26px monospace';
    ctx.fillStyle = this.settings.isInBarrel
      ? '#b52822'
      : (this.settings.rideState === 'RIDING' ? '#0b6e64' : '#073b4c');
    ctx.fillText(`${this.settings.rideState}   ${kmh} km/h${stallTrimTag}`, 256, 42);

    // Visual Arms-vs-Horizon Carve Bar
    const cx = 256;
    const cy = 84;
    const barHalf = 110;
    ctx.strokeStyle = 'rgba(7, 59, 76, 0.35)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(cx - barHalf - 16, cy);
    ctx.lineTo(cx + barHalf + 16, cy);
    ctx.stroke();
    ctx.setLineDash([]);

    const angle = this.supBoard.armCarveInput * 0.34;
    const dx = Math.cos(angle) * barHalf;
    const dy = Math.sin(angle) * barHalf;
    ctx.strokeStyle = '#b52822';
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - dx, cy - dy);
    ctx.lineTo(cx + dx, cy + dy);
    ctx.stroke();

    ctx.fillStyle = '#073b4c';
    ctx.beginPath();
    ctx.arc(cx - dx, cy - dy, 7, 0, Math.PI * 2);
    ctx.arc(cx + dx, cy + dy, 7, 0, Math.PI * 2);
    ctx.fill();

    ctx.font = '19px monospace';
    ctx.fillStyle = '#1e293b';
    if (this.settings.isInBarrel || this.settings.bestTubeTime > 0.35) {
      ctx.fillText(
        `Tube: ${this.settings.currentTubeTime.toFixed(1)}s (Best ${this.settings.bestTubeTime.toFixed(1)}s) | Ride: ${this.settings.currentRideTime.toFixed(1)}s`,
        256,
        132
      );
    } else {
      ctx.fillText(
        `Set: ${this.settings.nextWaveEta.toFixed(1)}s  Ride: ${this.settings.currentRideTime.toFixed(1)}s (Best ${this.settings.bestRideTime.toFixed(1)}s)`,
        256,
        132
      );
    }

    ctx.font = '15px monospace';
    ctx.fillStyle = '#475569';
    ctx.fillText(`${this.settings.getLocation().shortName} | ${this.settings.getWavePresetName()}`, 256, 162);
    this._hudTex.needsUpdate = true;
  }

  update(delta) {
    if (!this.supBoard) return;
    const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.supBoard.yaw);
    const offset = new THREE.Vector3(0, 0.22, -0.84).applyQuaternion(qYaw);
    this.group.position.copy(this.supBoard.position).add(offset);
    this.group.quaternion.copy(qYaw);

    if (this._toastTimer > 0.0) {
      this._toastTimer -= delta;
      if (this._toastTimer <= 0.0) this._toastMesh.visible = false;
    }

    this._hudRedrawAccum += delta;
    if (this._hudRedrawAccum >= 0.08) {
      this._hudRedrawAccum = 0.0;
      this._redrawBoardHud();
    }
  }
}
