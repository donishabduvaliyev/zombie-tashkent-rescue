/**
 * Pure, frame-stamped input struct cleanly decoupled from DOM/device events.
 * Designed to be serializable directly for v2 multiplayer replication.
 */
export interface InputSnapshot {
  throttle: number; // 0..1
  brake: number; // 0..1
  steer: number; // -1 (left) .. +1 (right)
  handbrake: boolean;
  nitro: boolean;
  horn: boolean;

  moveX: number; // -1..1 (strafe)
  moveZ: number; // -1..1 (forward/back)
  sprint: boolean;
  crouch: boolean;
  jump: boolean;
  aim: boolean;
  fire: boolean;

  lookDX: number; // radians delta
  lookDY: number; // radians delta
}

export interface InputActions {
  onInteract?: () => void; // F (Enter/Exit car)
  onCameraToggle?: () => void; // C
  onLightsToggle?: () => void; // L
  onMapToggle?: () => void; // M
  onTimeCycle?: () => void; // T
  onSettingsToggle?: () => void; // Esc
  onResetOrReload?: () => void; // R (reset car when driving, reload when on foot)
  onWeaponSlot?: (slot: 1 | 2 | 3 | 4) => void; // 1..4
  onLoot?: () => void; // E
  onHeal?: () => void; // Q
  onRefuel?: () => void; // G
  onWorkbenchToggle?: () => void; // B
}

export class InputManager {
  private readonly keys = new Set<string>();
  private lookDX = 0;
  private lookDY = 0;
  private mouseRight = false;
  private mouseLeft = false;
  private isDragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;
  private isOnFoot = false;
  private isOverlayOpen = false;
  public mouseSensitivity = 0.0028;

  // Touch state
  private touchThrottle = 0;
  private touchBrake = 0;
  private touchSteer = 0;
  private touchHandbrake = false;
  private touchFire = false;

  private readonly actions: InputActions;
  private readonly canvas: HTMLCanvasElement;

  private readonly onKeyDown = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    const code = e.code;

    if (
      code === 'Space' ||
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight'
    ) {
      e.preventDefault();
    }

    if (!e.repeat) {
      if (code === 'KeyF') this.actions.onInteract?.();
      else if (code === 'KeyC') this.actions.onCameraToggle?.();
      else if (code === 'KeyL') this.actions.onLightsToggle?.();
      else if (code === 'KeyM') this.actions.onMapToggle?.();
      else if (code === 'KeyT') this.actions.onTimeCycle?.();
      else if (code === 'Escape') this.actions.onSettingsToggle?.();
      else if (code === 'KeyR') this.actions.onResetOrReload?.();
      else if (code === 'KeyE') this.actions.onLoot?.();
      else if (code === 'KeyQ') this.actions.onHeal?.();
      else if (code === 'KeyG') this.actions.onRefuel?.();
      else if (code === 'KeyB') this.actions.onWorkbenchToggle?.();
      else if (code === 'Digit1') this.actions.onWeaponSlot?.(1);
      else if (code === 'Digit2') this.actions.onWeaponSlot?.(2);
      else if (code === 'Digit3') this.actions.onWeaponSlot?.(3);
      else if (code === 'Digit4') this.actions.onWeaponSlot?.(4);
    }
    this.keys.add(code);
  };

  private readonly onKeyUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private readonly onMouseMove = (e: MouseEvent) => {
    if (this.isOverlayOpen) return;
    if (document.pointerLockElement === this.canvas) {
      this.lookDX += e.movementX * this.mouseSensitivity;
      this.lookDY += e.movementY * this.mouseSensitivity;
    } else if (this.isDragging) {
      const dx = e.clientX - this.lastPointerX;
      const dy = e.clientY - this.lastPointerY;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      this.lookDX += dx * this.mouseSensitivity * 1.4;
      this.lookDY += dy * this.mouseSensitivity * 1.4;
    }
  };

  private readonly onMouseDown = (e: MouseEvent) => {
    if (this.isOverlayOpen) return;
    if (e.button === 2) {
      this.mouseRight = true;
    } else if (e.button === 0) {
      this.mouseLeft = true;
      this.isDragging = true;
      this.lastPointerX = e.clientX;
      this.lastPointerY = e.clientY;
      if (this.isOnFoot && document.pointerLockElement !== this.canvas) {
        try {
          const ret = this.canvas.requestPointerLock?.() as unknown as Promise<void> | undefined;
          if (ret && typeof ret.catch === 'function') ret.catch(() => {});
        } catch {
          // Ignore pointer-lock errors in embedded webviews
        }
      }
    }
  };

  private readonly onMouseUp = (e: MouseEvent) => {
    if (e.button === 2) this.mouseRight = false;
    if (e.button === 0) {
      this.mouseLeft = false;
      this.isDragging = false;
    }
  };

  private readonly onContextMenu = (e: MouseEvent) => {
    e.preventDefault();
  };

  private readonly onBlur = () => {
    this.keys.clear();
    this.mouseLeft = false;
    this.mouseRight = false;
    this.isDragging = false;
  };

  constructor(canvas: HTMLCanvasElement, actions: InputActions) {
    this.canvas = canvas;
    this.actions = actions;

    window.addEventListener('keydown', this.onKeyDown, { passive: false });
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('mousemove', this.onMouseMove);
    canvas.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    canvas.addEventListener('contextmenu', this.onContextMenu);
    window.addEventListener('blur', this.onBlur);
  }

  public setOnFoot(onFoot: boolean): void {
    this.isOnFoot = onFoot;
    if (!onFoot && document.pointerLockElement === this.canvas) {
      document.exitPointerLock?.();
    }
  }

  public setOverlayOpen(open: boolean): void {
    this.isOverlayOpen = open;
    if (open && document.pointerLockElement === this.canvas) {
      document.exitPointerLock?.();
    }
    if (open) {
      this.keys.clear();
      this.mouseLeft = false;
      this.mouseRight = false;
    }
  }

  public setTouchControl(control: 'gas' | 'brake' | 'left' | 'right' | 'handbrake' | 'fire', active: boolean): void {
    if (control === 'gas') this.touchThrottle = active ? 1 : 0;
    else if (control === 'brake') this.touchBrake = active ? 1 : 0;
    else if (control === 'left') this.touchSteer = active ? -1 : this.touchSteer === -1 ? 0 : this.touchSteer;
    else if (control === 'right') this.touchSteer = active ? 1 : this.touchSteer === 1 ? 0 : this.touchSteer;
    else if (control === 'handbrake') this.touchHandbrake = active;
    else if (control === 'fire') this.touchFire = active;
  }

  public sample(): InputSnapshot {
    const k = this.keys;
    let throttle = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) || this.touchThrottle;
    let brake = (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) || this.touchBrake;
    let steer =
      (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) -
      (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    if (this.touchSteer !== 0) steer = this.touchSteer;

    let moveX = steer;
    let moveZ =
      (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) -
      (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    if (this.touchThrottle) moveZ = 1;
    if (this.touchBrake) moveZ = -1;

    // Basic Gamepad API support
    const gp = navigator.getGamepads?.()?.[0];
    if (gp) {
      const dead = 0.14;
      if (Math.abs(gp.axes[0]) > dead) {
        steer = gp.axes[0];
        moveX = gp.axes[0];
      }
      if (gp.buttons[7]?.value > 0.05) throttle = Math.max(throttle, gp.buttons[7].value);
      if (gp.buttons[6]?.value > 0.05) brake = Math.max(brake, gp.buttons[6].value);
      if (Math.abs(gp.axes[2]) > dead) this.lookDX += gp.axes[2] * 0.04;
      if (Math.abs(gp.axes[3]) > dead) this.lookDY += gp.axes[3] * 0.03;
    }

    const snap: InputSnapshot = {
      throttle: this.isOverlayOpen ? 0 : throttle,
      brake: this.isOverlayOpen ? 0 : brake,
      steer: this.isOverlayOpen ? 0 : steer,
      handbrake: !this.isOverlayOpen && (k.has('Space') || this.touchHandbrake),
      nitro: !this.isOverlayOpen && (k.has('ShiftLeft') || k.has('ShiftRight')),
      horn: !this.isOverlayOpen && k.has('KeyH'),

      moveX: this.isOverlayOpen ? 0 : moveX,
      moveZ: this.isOverlayOpen ? 0 : moveZ,
      sprint: !this.isOverlayOpen && (k.has('ShiftLeft') || k.has('ShiftRight')),
      crouch: !this.isOverlayOpen && (k.has('ControlLeft') || k.has('ControlRight')),
      jump: !this.isOverlayOpen && k.has('Space'),
      aim: !this.isOverlayOpen && this.mouseRight,
      fire: !this.isOverlayOpen && (this.touchFire || (this.isOnFoot ? this.mouseLeft : this.mouseRight && this.mouseLeft)),

      lookDX: this.lookDX,
      lookDY: this.lookDY,
    };

    this.lookDX = 0;
    this.lookDY = 0;
    return snap;
  }

  public dispose(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('mousemove', this.onMouseMove);
    this.canvas.removeEventListener('mousedown', this.onMouseDown);
    window.removeEventListener('mouseup', this.onMouseUp);
    this.canvas.removeEventListener('contextmenu', this.onContextMenu);
    window.removeEventListener('blur', this.onBlur);
  }
}
