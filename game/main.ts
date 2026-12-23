/**
 * The sample game: a small plain-canvas game with no library. The player moves with the arrow keys or WASD and collects
 * stars; each star scores one point.
 *
 * It shows how any HTML game joins the host page through the codewrx bridge (`public/codewrx-bridge.js`, included by
 * `game/index.html`): it starts the handshake, reports `progress()` while it sets up and `complete()` when it is
 * playable, posts `game:score` only when the score changes (a discrete event — per-frame values never cross the bridge),
 * answers the overlay's `demo:ping`, stops on its `game:pause`, and lets go of the keyboard (and any pointer lock) while the host's menu is open.
 *
 * To bring a Phaser or PixiJS game instead, `npm install phaser` (or `pixi.js`), import it here and keep the bridge calls.
 */

/** A point or a velocity, in CSS pixels. */
interface Vector2 {
    x: number;
    y: number;
}

/** A collectible star. */
interface Star {
    /** Center, in CSS pixels. */
    position: Vector2;
    /** Phase of its twinkle, in radians. */
    twinklePhase: number;
}

/** The discrete event posted each time the score changes. Data: `{ score: number }`. */
const SCORE_MESSAGE: string = "game:score";

/** The overlay's ping request; answered with `{ pong: true }`. */
const PING_MESSAGE: string = "demo:ping";

/** Posted by the overlay to pause or resume. Data: `{ paused: boolean }`. */
const PAUSE_MESSAGE: string = "game:pause";

/** Player speed, in CSS pixels per second. */
const PLAYER_SPEED: number = 380;

/** Player radius, in CSS pixels. */
const PLAYER_RADIUS: number = 18;

/** Star radius, in CSS pixels. */
const STAR_RADIUS: number = 14;

/** Corners of each star. */
const STAR_POINT_COUNT: number = 5;

/** How much a star's size pulses, as a fraction of its radius. */
const STAR_PULSE_AMOUNT: number = 0.12;

/** A star's inner corner radius, as a fraction of its outer radius. */
const STAR_INNER_RADIUS_RATIO: number = 0.45;

/** The player's glow radius, as a multiple of its radius. */
const PLAYER_GLOW_SCALE: number = 1.8;

/** The score text's distance from the field's top-left corner, in CSS pixels. */
const SCORE_TEXT_INSET: number = 16;

/** How many stars are on the field at once. */
const STAR_COUNT: number = 4;

/** The gap kept between a new star and the field's edge, in CSS pixels. */
const FIELD_MARGIN: number = 48;

/** Spacing of the background grid, in CSS pixels. */
const GRID_SPACING: number = 48;

/** Twinkle speed of the stars, in radians per second. */
const TWINKLE_RADIANS_PER_SECOND: number = 3;

/** The longest frame step the simulation takes, in seconds, so a tab that was hidden does not teleport the player. */
const MAX_FRAME_SECONDS: number = 0.05;

/** Milliseconds per second. */
const MILLISECONDS_PER_SECOND: number = 1000;

/** Full turn, in radians. */
const FULL_TURN: number = Math.PI * 2;

/** The keys that move the player, by direction. */
const MOVE_KEYS: Readonly<Record<string, Vector2>> = {
    ArrowLeft: { x: -1, y: 0 },
    ArrowRight: { x: 1, y: 0 },
    ArrowUp: { x: 0, y: -1 },
    ArrowDown: { x: 0, y: 1 },
    a: { x: -1, y: 0 },
    d: { x: 1, y: 0 },
    w: { x: 0, y: -1 },
    s: { x: 0, y: 1 },
};

/** The game's colours. */
const Palette = {
    background: "#0b0f1a",
    grid: "rgba(79, 195, 247, 0.08)",
    player: "#4fc3f7",
    playerGlow: "rgba(79, 195, 247, 0.35)",
    star: "#ffd54f",
    text: "#e8edf5",
    pauseShade: "rgba(11, 15, 26, 0.55)",
} as const;

/**
 * The key name used for movement: letters lowercased, so WASD works with Caps Lock on.
 * @param key The DOM `key`.
 * @returns The key name {@link MOVE_KEYS} is indexed by.
 */
function movementKeyOf(key: string): string {
    return key.length === 1 ? key.toLowerCase() : key;
}

/** The sample game: input, simulation, drawing and the bridge calls. */
class SampleGame {
    /** The bridge, or null when the page did not include `codewrx-bridge.js`. */
    private readonly bridge: CodewrxBridgeApi | null = window.CodewrxBridge ?? null;
    /** The game's canvas. */
    private readonly canvas: HTMLCanvasElement;
    /** The canvas's 2D context. */
    private readonly context: CanvasRenderingContext2D;
    /** The movement keys held down now. */
    private readonly heldKeys: Set<string> = new Set();
    /** The stars on the field. */
    private readonly stars: Star[] = [];
    /** The player's center, in CSS pixels. */
    private readonly playerPosition: Vector2 = { x: 0, y: 0 };
    /** Reused each frame for the movement direction, so the frame loop allocates nothing. */
    private readonly moveDirection: Vector2 = { x: 0, y: 0 };
    /** The field's size, in CSS pixels. */
    private fieldWidth: number = 0;
    /** The field's height, in CSS pixels. */
    private fieldHeight: number = 0;
    /** Stars collected. */
    private score: number = 0;
    /** True while the overlay's Pause is on. */
    private isPauseWanted: boolean = false;
    /** True while the host's menu is open. */
    private isMenuOpen: boolean = false;
    /** True while either holds: the game ignores keys and stops moving. */
    private isPaused: boolean = false;
    /** The pending animation frame, or 0 when the loop is stopped. */
    private animationFrameId: number = 0;
    /** The previous frame's time stamp, in milliseconds, or 0 before the first frame. */
    private previousFrameTime: number = 0;

    /**
     * Creates the game on the page's canvas.
     * @param canvas The canvas to draw on.
     * @throws {Error} When the canvas has no 2D context.
     */
    constructor(canvas: HTMLCanvasElement) {
        const context: CanvasRenderingContext2D | null = canvas.getContext("2d");
        if (context == null) throw new Error("The sample game needs a 2D canvas context.");
        this.canvas = canvas;
        this.context = context;
    }

    /**
     * Sets the game up and starts it, reporting each setup step to the host's loading screen. Setup is synchronous here;
     * a game that loads assets reports `progress()` as each one arrives and `complete()` after the last.
     */
    public start(): void {
        this.bridge?.start();
        this.bridge?.progress(10, "Preparing the field");
        this.resizeCanvas();
        this.playerPosition.x = this.fieldWidth / 2;
        this.playerPosition.y = this.fieldHeight / 2;
        this.bridge?.progress(50, "Scattering stars");
        for (let i = 0; i < STAR_COUNT; i++) this.stars.push({ position: this.randomFieldPoint(), twinklePhase: Math.random() * FULL_TURN });
        this.bridge?.progress(80, "Listening for input");
        this.listen();
        this.bridge?.progress(100, "Ready");
        this.bridge?.complete();
        this.postScore();
        this.canvas.focus();
        this.startLoop();
    }

    /** Subscribes to input, resizing and the host's messages. */
    private listen(): void {
        window.addEventListener("keydown", (event: KeyboardEvent) => this.handleKey(event, true));
        window.addEventListener("keyup", (event: KeyboardEvent) => this.handleKey(event, false));
        window.addEventListener("blur", () => this.heldKeys.clear());
        window.addEventListener("resize", () => this.resizeCanvas());
        this.canvas.addEventListener("pointerdown", () => this.takeFocus());
        this.bridge?.onPointerLock((wanted: boolean) => {
            this.isMenuOpen = !wanted;
            this.setPaused(this.isPauseWanted || this.isMenuOpen);
        });
        this.bridge?.on(PAUSE_MESSAGE, (data: unknown) => {
            this.isPauseWanted = (data as { paused?: boolean } | null)?.paused === true;
            this.setPaused(this.isPauseWanted || this.isMenuOpen);
        });
        this.bridge?.on(PING_MESSAGE, (_data: unknown, envelope: CodewrxMessageEnvelope) => this.bridge?.reply(envelope, { pong: true }));
    }

    /**
     * Records a movement key going down or up. Ignored while the game is paused.
     * @param event The keyboard event.
     * @param isDown True on keydown.
     */
    private handleKey(event: KeyboardEvent, isDown: boolean): void {
        const key: string = movementKeyOf(event.key);
        if (MOVE_KEYS[key] == null) return;
        event.preventDefault();
        if (this.isPaused) return;
        if (isDown) this.heldKeys.add(key);
        else this.heldKeys.delete(key);
    }

    /**
     * Pauses while the overlay asks for it or the host's menu is open: keys are released and ignored and the loop stops. Resuming takes the keyboard
     * back and restarts the loop.
     * @param isPaused True to pause.
     */
    private setPaused(isPaused: boolean): void {
        if (this.isPaused === isPaused) return;
        this.isPaused = isPaused;
        this.heldKeys.clear();
        if (isPaused) {
            this.stopLoop();
            this.canvas.blur();
            this.drawFrame(performance.now());
            return;
        }
        this.takeFocus();
        this.startLoop();
    }

    /** Gives the canvas keyboard focus, unless the game is paused. */
    private takeFocus(): void {
        if (this.isPaused) return;
        this.canvas.focus({ preventScroll: true });
    }

    /** Starts the frame loop. */
    private startLoop(): void {
        if (this.animationFrameId !== 0) return;
        this.previousFrameTime = 0;
        this.animationFrameId = requestAnimationFrame((time: number) => this.runFrame(time));
    }

    /** Stops the frame loop. */
    private stopLoop(): void {
        if (this.animationFrameId === 0) return;
        cancelAnimationFrame(this.animationFrameId);
        this.animationFrameId = 0;
    }

    /**
     * One frame: moves the player, collects stars and draws.
     * @param time The frame's time stamp, in milliseconds.
     */
    private runFrame(time: number): void {
        const elapsedSeconds: number = this.previousFrameTime === 0 ? 0 : (time - this.previousFrameTime) / MILLISECONDS_PER_SECOND;
        this.previousFrameTime = time;
        this.movePlayer(Math.min(elapsedSeconds, MAX_FRAME_SECONDS));
        this.collectStars();
        this.drawFrame(time);
        this.animationFrameId = requestAnimationFrame((nextTime: number) => this.runFrame(nextTime));
    }

    /**
     * Moves the player along the held keys, at constant speed in any direction, and keeps it on the field.
     * @param elapsedSeconds The frame step, in seconds.
     */
    private movePlayer(elapsedSeconds: number): void {
        this.moveDirection.x = 0;
        this.moveDirection.y = 0;
        for (const key of this.heldKeys) {
            this.moveDirection.x += MOVE_KEYS[key].x;
            this.moveDirection.y += MOVE_KEYS[key].y;
        }
        const length: number = Math.hypot(this.moveDirection.x, this.moveDirection.y);
        if (length === 0) return;
        const step: number = (PLAYER_SPEED * elapsedSeconds) / length;
        this.playerPosition.x = this.clamp(this.playerPosition.x + this.moveDirection.x * step, PLAYER_RADIUS, this.fieldWidth - PLAYER_RADIUS);
        this.playerPosition.y = this.clamp(this.playerPosition.y + this.moveDirection.y * step, PLAYER_RADIUS, this.fieldHeight - PLAYER_RADIUS);
    }

    /** Scores and respawns every star the player touches. */
    private collectStars(): void {
        const touchDistance: number = PLAYER_RADIUS + STAR_RADIUS;
        let collected: number = 0;
        for (const star of this.stars) {
            const distance: number = Math.hypot(star.position.x - this.playerPosition.x, star.position.y - this.playerPosition.y);
            if (distance > touchDistance) continue;
            collected += 1;
            this.placeRandomly(star.position);
        }
        if (collected === 0) return;
        this.score += collected;
        this.postScore();
    }

    /** Posts the score to the host: called only when it changes, never per frame. */
    private postScore(): void {
        this.bridge?.post(SCORE_MESSAGE, { score: this.score });
    }

    /**
     * Draws the field, the stars, the player and — with no host to show it — the score; dimmed while paused.
     * @param time The frame's time stamp, in milliseconds.
     */
    private drawFrame(time: number): void {
        const context: CanvasRenderingContext2D = this.context;
        context.fillStyle = Palette.background;
        context.fillRect(0, 0, this.fieldWidth, this.fieldHeight);
        this.drawGrid();
        const twinkleAngle: number = (time / MILLISECONDS_PER_SECOND) * TWINKLE_RADIANS_PER_SECOND;
        for (const star of this.stars) this.drawStar(star, twinkleAngle);
        this.drawPlayer();
        if (this.bridge == null || !this.bridge.isConnected) this.drawScoreText();
        if (this.isPaused) this.drawPauseShade();
    }

    /** Draws the background grid. */
    private drawGrid(): void {
        const context: CanvasRenderingContext2D = this.context;
        context.strokeStyle = Palette.grid;
        context.lineWidth = 1;
        context.beginPath();
        for (let x = GRID_SPACING; x < this.fieldWidth; x += GRID_SPACING) {
            context.moveTo(x, 0);
            context.lineTo(x, this.fieldHeight);
        }
        for (let y = GRID_SPACING; y < this.fieldHeight; y += GRID_SPACING) {
            context.moveTo(0, y);
            context.lineTo(this.fieldWidth, y);
        }
        context.stroke();
    }

    /**
     * Draws one five-pointed star that pulses gently.
     * @param star The star.
     * @param twinkleAngle The shared twinkle angle, in radians.
     */
    private drawStar(star: Star, twinkleAngle: number): void {
        const context: CanvasRenderingContext2D = this.context;
        const cornerCount: number = STAR_POINT_COUNT * 2;
        const pulse: number = 1 + STAR_PULSE_AMOUNT * Math.sin(twinkleAngle + star.twinklePhase);
        const outerRadius: number = STAR_RADIUS * pulse;
        const innerRadius: number = outerRadius * STAR_INNER_RADIUS_RATIO;
        context.beginPath();
        for (let i = 0; i < cornerCount; i++) {
            const isOuterCorner: boolean = i % 2 === 0;
            const radius: number = isOuterCorner ? outerRadius : innerRadius;
            const angle: number = (i / cornerCount) * FULL_TURN - Math.PI / 2;
            context.lineTo(star.position.x + Math.cos(angle) * radius, star.position.y + Math.sin(angle) * radius);
        }
        context.closePath();
        context.fillStyle = Palette.star;
        context.fill();
    }

    /** Draws the player: a glowing disc. */
    private drawPlayer(): void {
        const context: CanvasRenderingContext2D = this.context;
        const glowRadius: number = PLAYER_RADIUS * PLAYER_GLOW_SCALE;
        context.fillStyle = Palette.playerGlow;
        context.beginPath();
        context.arc(this.playerPosition.x, this.playerPosition.y, glowRadius, 0, FULL_TURN);
        context.fill();
        context.fillStyle = Palette.player;
        context.beginPath();
        context.arc(this.playerPosition.x, this.playerPosition.y, PLAYER_RADIUS, 0, FULL_TURN);
        context.fill();
    }

    /** Draws the score in the corner, for when the game runs with no host page to show it. */
    private drawScoreText(): void {
        const context: CanvasRenderingContext2D = this.context;
        context.fillStyle = Palette.text;
        context.font = "600 18px system-ui, sans-serif";
        context.textBaseline = "top";
        context.fillText(`Score ${this.score}`, SCORE_TEXT_INSET, SCORE_TEXT_INSET);
    }

    /** Dims the field while the host's menu is open. */
    private drawPauseShade(): void {
        this.context.fillStyle = Palette.pauseShade;
        this.context.fillRect(0, 0, this.fieldWidth, this.fieldHeight);
    }

    /** Matches the canvas's pixel size to its shown size and the screen's pixel ratio; keeps the player on the field. */
    private resizeCanvas(): void {
        const pixelRatio: number = window.devicePixelRatio || 1;
        this.fieldWidth = this.canvas.clientWidth;
        this.fieldHeight = this.canvas.clientHeight;
        this.canvas.width = Math.round(this.fieldWidth * pixelRatio);
        this.canvas.height = Math.round(this.fieldHeight * pixelRatio);
        this.context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
        this.playerPosition.x = this.clamp(this.playerPosition.x, PLAYER_RADIUS, this.fieldWidth - PLAYER_RADIUS);
        this.playerPosition.y = this.clamp(this.playerPosition.y, PLAYER_RADIUS, this.fieldHeight - PLAYER_RADIUS);
        if (this.isPaused) this.drawFrame(performance.now());
    }

    /**
     * A random point on the field, away from its edges.
     * @returns The point, in CSS pixels.
     */
    private randomFieldPoint(): Vector2 {
        const point: Vector2 = { x: 0, y: 0 };
        this.placeRandomly(point);
        return point;
    }

    /**
     * Moves a point to a random spot on the field, away from its edges.
     * @param point The point to move, in CSS pixels.
     */
    private placeRandomly(point: Vector2): void {
        point.x = FIELD_MARGIN + Math.random() * Math.max(0, this.fieldWidth - FIELD_MARGIN * 2);
        point.y = FIELD_MARGIN + Math.random() * Math.max(0, this.fieldHeight - FIELD_MARGIN * 2);
    }

    /**
     * Keeps a value inside a range.
     * @param value The value.
     * @param minimum The lowest allowed value.
     * @param maximum The highest allowed value.
     * @returns The clamped value.
     */
    private clamp(value: number, minimum: number, maximum: number): number {
        return Math.min(maximum, Math.max(minimum, value));
    }
}

/** The canvas `game/index.html` provides. */
const gameCanvas: HTMLCanvasElement = document.getElementById("game-canvas") as HTMLCanvasElement;
new SampleGame(gameCanvas).start();
