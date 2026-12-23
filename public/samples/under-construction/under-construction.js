/**
 * The starter scene: a half-finished building site with an "Under Construction" sign, drawn on a plain canvas with no
 * library. The picture is a still of the scene the other starters load in 3D; only the dust in the sunlight moves.
 *
 * It fills any screen by cover-fitting the picture around the sign, answers the overlay's `demo:ping`, and stops drawing on
 * its `game:pause` and while the host's menu is open.
 */
/** The building site, beside this file. */
const PICTURE_FILE = "under-construction.webp";
/** The overlay's ping request; answered with `{ pong: true }`. */
const PING_MESSAGE = "demo:ping";
/** Posted by the overlay to pause or resume. Data: `{ paused: boolean }`. */
const PAUSE_MESSAGE = "game:pause";
/** The sign's place in the picture, as fractions of its width and height: what stays in view on a narrow screen. */
const SIGN_FOCUS = { x: 0.69, y: 0.66 };
/** How many dust motes drift through the picture. */
const MOTE_COUNT = 60;
/** Where motes live, as fractions of the picture: the sunlit air between the frame and the wall. */
const MOTE_AREA = { left: 0.2, top: 0.1, width: 0.72, height: 0.75 };
/** A mote's smallest and largest radius, as a fraction of the picture's height. */
const MOTE_RADIUS_MINIMUM = 0.0012;
const MOTE_RADIUS_MAXIMUM = 0.0032;
/** Drift speed, in picture widths (sideways) and heights (upward) per second. */
const MOTE_SIDEWAYS_SPEED = 0.006;
const MOTE_UPWARD_SPEED = 0.009;
/** A mote's strongest opacity, and how fast it glints, in radians per second. */
const MOTE_OPACITY = 0.85;
const MOTE_GLINT_SPEED = 0.7;
/** The dust's colour: warm sunlight. */
const MOTE_COLOR = "#fff2d8";
/** A full circle, in radians. */
const FULL_TURN = Math.PI * 2;
const MILLISECONDS_PER_SECOND = 1000;
/** With less motion asked for, the dust moves at this share of its speed. */
const REDUCED_MOTION_SPEED_FACTOR = 0.35;
/** The longest step one frame may simulate, in seconds, so a hidden tab does not jump on return. */
const MAX_FRAME_SECONDS = 0.1;

/** The starter scene: the picture, the dust and the bridge calls. */
class UnderConstruction {
    /** The bridge, or null when the page did not include `codewrx-bridge.js`. */
    bridge = window.CodewrxBridge ?? null;
    /** The page's canvas. */
    canvas;
    /** The canvas's 2D context. */
    context;
    /** The building site. */
    picture = new Image();
    /** The dust. */
    motes = [];
    /** Where the picture is drawn now. */
    pictureRectangle = { x: 0, y: 0, width: 0, height: 0 };
    /** How fast the dust moves: 1, or less for people who ask their system for less motion. */
    speedFactor = window.matchMedia("(prefers-reduced-motion: reduce)").matches ? REDUCED_MOTION_SPEED_FACTOR : 1;
    /** True while the overlay has paused the scene. */
    isPaused = false;
    /** True while the host's menu is open. */
    isMenuOpen = false;
    /** The pending animation frame, or 0 when the loop is stopped. */
    animationFrameId = 0;
    /** The previous frame's time stamp, in milliseconds, or 0 before the first frame. */
    previousFrameTime = 0;

    /**
     * Creates the scene on the page's canvas.
     * @param canvas The canvas to draw on.
     * @throws {Error} When the canvas has no 2D context.
     */
    constructor(canvas) {
        const context = canvas.getContext("2d");
        if (context == null)
            throw new Error("The starter scene needs a 2D canvas context.");
        this.canvas = canvas;
        this.context = context;
    }
    /** Loads the picture behind the host's loading screen, then shows the scene. */
    async start() {
        void this.bridge?.start();
        this.bridge?.on(PING_MESSAGE, (_data, envelope) => this.bridge?.reply(envelope, { pong: true }));
        this.bridge?.progress(10, "Opening the site");
        this.canvas.setAttribute("aria-label", "A building site with a yellow sign: Under construction. Your game is being built here.");
        this.picture.src = PICTURE_FILE;
        try {
            await this.picture.decode();
        }
        catch (decodeError) {
            console.error("The starter scene's picture did not load.", decodeError);
        }
        this.scatterMotes();
        this.resizeCanvas();
        window.addEventListener("resize", () => this.resizeCanvas());
        this.bridge?.onPointerLock((wanted) => {
            this.isMenuOpen = !wanted;
            this.updateLoop();
        });
        this.bridge?.on(PAUSE_MESSAGE, (data) => {
            this.isPaused = data?.paused === true;
            this.updateLoop();
        });
        this.bridge?.progress(100, "Ready");
        this.bridge?.complete();
        this.updateLoop();
    }
    /** Runs the frame loop, or stops it while the scene is paused or the host's menu is open. */
    updateLoop() {
        if (this.isPaused || this.isMenuOpen)
            this.stopLoop();
        else
            this.startLoop();
    }
    /** Places the dust. */
    scatterMotes() {
        for (let i = 0; i < MOTE_COUNT; i++) {
            this.motes.push({
                x: MOTE_AREA.left + Math.random() * MOTE_AREA.width,
                y: MOTE_AREA.top + Math.random() * MOTE_AREA.height,
                radius: MOTE_RADIUS_MINIMUM + Math.random() * (MOTE_RADIUS_MAXIMUM - MOTE_RADIUS_MINIMUM),
                speed: 0.4 + Math.random() * 0.6,
                glintPhase: Math.random() * FULL_TURN,
            });
        }
    }
    /** Starts the frame loop. */
    startLoop() {
        if (this.animationFrameId !== 0)
            return;
        this.previousFrameTime = 0;
        this.animationFrameId = requestAnimationFrame((time) => this.runFrame(time));
    }
    /** Stops the frame loop; the last frame stays on screen. */
    stopLoop() {
        cancelAnimationFrame(this.animationFrameId);
        this.animationFrameId = 0;
    }

    /**
     * One frame: moves the dust and draws.
     * @param time The frame's time stamp, in milliseconds.
     */
    runFrame(time) {
        const elapsedSeconds = this.previousFrameTime === 0 ? 0 : (time - this.previousFrameTime) / MILLISECONDS_PER_SECOND;
        this.previousFrameTime = time;
        this.moveMotes(Math.min(elapsedSeconds, MAX_FRAME_SECONDS) * this.speedFactor);
        this.drawScene();
        this.animationFrameId = requestAnimationFrame((nextTime) => this.runFrame(nextTime));
    }

    /**
     * Drifts the dust up and sideways; a mote that leaves its area comes back on the other side, where it is invisible.
     * @param elapsedSeconds The frame step, in seconds.
     */
    moveMotes(elapsedSeconds) {
        for (const mote of this.motes) {
            mote.x += MOTE_SIDEWAYS_SPEED * mote.speed * elapsedSeconds;
            mote.y -= MOTE_UPWARD_SPEED * mote.speed * elapsedSeconds;
            mote.glintPhase += MOTE_GLINT_SPEED * mote.speed * elapsedSeconds;
            if (mote.x > MOTE_AREA.left + MOTE_AREA.width)
                mote.x -= MOTE_AREA.width;
            if (mote.y < MOTE_AREA.top)
                mote.y += MOTE_AREA.height;
        }
    }
    /** Draws the picture and the dust over it. */
    drawScene() {
        const context = this.context;
        const { x, y, width, height } = this.pictureRectangle;
        if (this.picture.naturalWidth > 0)
            context.drawImage(this.picture, x, y, width, height);
        context.fillStyle = MOTE_COLOR;
        for (const mote of this.motes) {
            context.globalAlpha = MOTE_OPACITY * this.edgeFadeOf(mote) * (0.5 + 0.5 * Math.sin(mote.glintPhase));
            context.beginPath();
            context.arc(x + mote.x * width, y + mote.y * height, mote.radius * height, 0, FULL_TURN);
            context.fill();
        }
        context.globalAlpha = 1;
    }

    /**
     * How visible a mote is at its place: 1 in the middle of the dust's area, 0 at its edges.
     * @param mote The mote.
     * @returns The fade, from 0 to 1.
     */
    edgeFadeOf(mote) {
        const across = (mote.x - MOTE_AREA.left) / MOTE_AREA.width;
        const down = (mote.y - MOTE_AREA.top) / MOTE_AREA.height;
        return Math.max(0, Math.sin(across * Math.PI) * Math.sin(down * Math.PI));
    }
    /** Matches the canvas to the screen, fits the picture over it and redraws. */
    resizeCanvas() {
        const pixelRatio = window.devicePixelRatio || 1;
        this.canvas.width = Math.round(this.canvas.clientWidth * pixelRatio);
        this.canvas.height = Math.round(this.canvas.clientHeight * pixelRatio);
        const pictureWidth = this.picture.naturalWidth || 1;
        const pictureHeight = this.picture.naturalHeight || 1;
        const scale = Math.max(this.canvas.width / pictureWidth, this.canvas.height / pictureHeight);
        const rectangle = this.pictureRectangle;
        rectangle.width = pictureWidth * scale;
        rectangle.height = pictureHeight * scale;
        rectangle.x = this.offsetFor(this.canvas.width, rectangle.width, SIGN_FOCUS.x);
        rectangle.y = this.offsetFor(this.canvas.height, rectangle.height, SIGN_FOCUS.y);
        this.drawScene();
    }

    /**
     * Where one side of the picture starts, so the focus is centred without uncovering an edge.
     * @param canvasSize The canvas's width or height, in pixels.
     * @param pictureSize The drawn picture's width or height, in pixels.
     * @param focus The focus along that side, from 0 to 1.
     * @returns The offset, in canvas pixels: zero or negative.
     */
    offsetFor(canvasSize, pictureSize, focus) {
        return Math.min(0, Math.max(canvasSize - pictureSize, canvasSize / 2 - pictureSize * focus));
    }
}

void new UnderConstruction(document.getElementById("game-canvas")).start();
