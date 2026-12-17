import { REASON_MESSAGES } from "@codewrx/discord-game-client";
import type { GameClient, GameClientEvents, GameClientRefusalReason, GameClientResult } from "@codewrx/discord-game-client";
import { access } from "@codewrx/discord-game-client/access";
import { friendsAndInvites } from "@codewrx/discord-game-client/friends-and-invites";
import { leaderboards } from "@codewrx/discord-game-client/leaderboards";
import { multiplayer } from "@codewrx/discord-game-client/multiplayer";
import { profile } from "@codewrx/discord-game-client/profile";
import { saves } from "@codewrx/discord-game-client/saves";
import { shop } from "@codewrx/discord-game-client/shop";
import { signIn } from "@codewrx/discord-game-client/sign-in";
import { voice } from "@codewrx/discord-game-client/voice";
import { GameClientMessage, type MessageBus, type MessageData } from "./protocol";

/*
 * The Discord Game Client bridge (D53): a game in the frame (Unity C#, Unreal C++ or Blueprint) calls the page's Discord Game Client
 * with two messages on the one message bus. The game posts `gameClient:call` with the text
 * `{ "callId", "part", "method", "arguments" }`; the page runs the call and posts `gameClient:result` with the text
 * `{ "callId", "result" }`, where `result` is the call's `GameClientResult`. The client's events reach the game as
 * `gameClient:event` with the text `{ "name", "data" }`. The game never talks to Supabase itself.
 */

/** The client itself, beside its parts: `services()`. */
const CLIENT_PART_NAME = "client";

/** Makes the part of a client a game may call, by the name the game uses. */
const PART_FACTORIES = {
    signIn,
    access,
    profile,
    saves,
    friendsAndInvites: (client: GameClient) => friendsAndInvites(client),
    leaderboards,
    shop,
    multiplayer,
    voice,
    [CLIENT_PART_NAME]: (client: GameClient) => ({ services: () => client.services() }),
} as const;

/** A part name a game may call. */
type PartName = keyof typeof PART_FACTORIES;

/** The methods of each part, checked against the part factories' types so a renamed call fails to compile. */
type PartCalls = { [Part in PartName]: readonly (keyof ReturnType<(typeof PART_FACTORIES)[Part]>)[] };

/**
 * Every call a game may make, by part. Anything else is refused `invalidRequest`. `multiplayer.setCurrentSession` is
 * the one synchronous call; it is answered `ok` once done.
 */
export const GAME_CLIENT_CALLS: Readonly<Record<string, readonly string[]>> = {
    signIn: ["withDiscord", "withDiscordActivity", "signOut", "current"],
    access: ["canPlay", "requirePlay"],
    profile: ["read", "writeGameData", "deleteMyAccount"],
    saves: ["write", "read", "list", "remove"],
    friendsAndInvites: ["inviteLink", "shareInvite", "readInviteFromAddress", "discordFriends", "openDiscordInviteDialog"],
    leaderboards: ["listBoards", "post", "top", "aroundMe", "mine", "flushPendingScores"],
    shop: ["listProducts", "buy", "owned", "isOwned", "isSubscribed"],
    multiplayer: ["connection", "online", "session", "checkJoin", "members", "joinOptionsForInvite", "setCurrentSession"],
    voice: ["channel", "startVoice", "openInDiscord"],
    [CLIENT_PART_NAME]: ["services"],
} satisfies PartCalls;

/** The client events forwarded to the game. */
const FORWARDED_EVENTS: readonly (keyof GameClientEvents)[] = ["signedIn", "signedOut", "purchased", "entitlementsChanged", "sessionChanged"];

/** What a game posts as `gameClient:call`. */
export interface GameClientCall {
    /** The game's number for the call, repeated in the result. */
    callId: number;
    /** The part, e.g. `saves` (see {@link GAME_CLIENT_CALLS}). */
    part: string;
    /** The part's method, e.g. `read`. */
    method: string;
    /** The method's arguments, in order. */
    arguments: unknown[];
}

/** A part's methods, called by name. */
type CallablePart = Record<string, (...callArguments: unknown[]) => unknown>;

/**
 * Starts answering the game's Discord Game Client calls on the bus, and forwarding the client's events to the game. Answers
 * posted before the game's `bridge:ready` wait in the bus and go out after the handshake.
 * @param bus The frame's message bus (the one `GameManager.EventBus` is).
 * @param client The game's one client (`src/config/gameClient.ts`), or `null` without a Game Backend: every call is
 *     then refused `notConfigured`.
 * @returns A function that stops the bridge.
 */
export function startGameClientBridge(bus: MessageBus, client: GameClient | null): () => void {
    const parts: Map<PartName, CallablePart> = new Map();
    const handleCall = (data: MessageData): void => {
        void answerCall(bus, client, parts, data);
    };
    bus.OnMessage(GameClientMessage.Call, handleCall);
    const stopForwarding: (() => void)[] = client === null ? [] : FORWARDED_EVENTS.map((eventName) => forwardEvent(bus, client, eventName));
    return () => {
        bus.RemoveHandler(GameClientMessage.Call, handleCall);
        for (const stop of stopForwarding) stop();
    };
}

/**
 * Runs one call and posts its result. A message that is not a call with a number `callId` is ignored: there is no
 * call to answer.
 * @param bus The message bus.
 * @param client The game's client, or `null`.
 * @param parts The parts made so far, so each part is made once per bridge.
 * @param data The message's data: the call as JSON text (or as an object).
 */
async function answerCall(bus: MessageBus, client: GameClient | null, parts: Map<PartName, CallablePart>, data: MessageData): Promise<void> {
    const call: GameClientCall | null = readCall(data);
    if (call === null) {
        console.warn("[GameClientBridge] A gameClient:call without a callId was ignored.");
        return;
    }
    const result: GameClientResult<unknown> = await runCall(client, parts, call);
    bus.PostMessage(GameClientMessage.Result, JSON.stringify({ callId: call.callId, result }));
}

/**
 * Runs a call on the client.
 * @param client The game's client, or `null`.
 * @param parts The parts made so far.
 * @param call The call.
 * @returns The call's result; never throws.
 */
async function runCall(client: GameClient | null, parts: Map<PartName, CallablePart>, call: GameClientCall): Promise<GameClientResult<unknown>> {
    const allowedMethods: readonly string[] | undefined = Object.prototype.hasOwnProperty.call(GAME_CLIENT_CALLS, call.part) ? GAME_CLIENT_CALLS[call.part] : undefined;
    if (allowedMethods === undefined || !allowedMethods.includes(call.method)) {
        return refusedResult("invalidRequest", `The Discord Game Client has no call ${call.part}.${call.method}.`);
    }
    if (!Array.isArray(call.arguments)) return refusedResult("invalidRequest", "A call's arguments must be an array.");
    if (client === null) return refusedResult("notConfigured");
    const part: CallablePart = partOf(client, parts, call.part as PartName);
    try {
        const answer: unknown = await part[call.method](...call.arguments);
        // `multiplayer.setCurrentSession` answers nothing; every other call answers a GameClientResult.
        return isGameClientResult(answer) ? answer : { status: "ok", value: answer ?? null };
    } catch (error) {
        // Parts never throw; a bad argument type caught here is the game's mistake.
        return refusedResult("invalidRequest", error instanceof Error ? error.message : String(error));
    }
}

/**
 * Gives a part of the client, making it the first time.
 * @param client The game's client.
 * @param parts The parts made so far.
 * @param partName The part.
 * @returns The part's methods.
 */
function partOf(client: GameClient, parts: Map<PartName, CallablePart>, partName: PartName): CallablePart {
    const madePart: CallablePart | undefined = parts.get(partName);
    if (madePart !== undefined) return madePart;
    const newPart: CallablePart = PART_FACTORIES[partName](client) as unknown as CallablePart;
    parts.set(partName, newPart);
    return newPart;
}

/**
 * Forwards one client event to the game as `gameClient:event`.
 * @param bus The message bus.
 * @param client The game's client.
 * @param eventName The event.
 * @returns A function that stops forwarding it.
 */
function forwardEvent(bus: MessageBus, client: GameClient, eventName: keyof GameClientEvents): () => void {
    return client.on(eventName, (eventData: unknown) => {
        bus.PostMessage(GameClientMessage.Event, JSON.stringify({ name: eventName, data: eventData ?? null }));
    });
}

/**
 * Reads a call from a message's data: JSON text, as the engines post it, or an object.
 * @param data The message's data.
 * @returns The call, or `null` when the data has no number `callId`.
 */
function readCall(data: MessageData): GameClientCall | null {
    let candidate: unknown = data;
    if (typeof data === "string") {
        try {
            candidate = JSON.parse(data);
        } catch {
            return null;
        }
    }
    if (candidate === null || typeof candidate !== "object") return null;
    const fields = candidate as Record<string, unknown>;
    if (typeof fields.callId !== "number") return null;
    return {
        callId: fields.callId,
        part: typeof fields.part === "string" ? fields.part : "",
        method: typeof fields.method === "string" ? fields.method : "",
        arguments: (fields.arguments ?? []) as unknown[],
    };
}

/**
 * Checks that a value is a GameClientResult.
 * @param value Any value.
 * @returns True for `{ status: 'ok' | 'refused' | 'notSent', … }`.
 */
function isGameClientResult(value: unknown): value is GameClientResult<unknown> {
    if (value === null || typeof value !== "object") return false;
    const status: unknown = (value as { status?: unknown }).status;
    return status === "ok" || status === "refused" || status === "notSent";
}

/**
 * Makes a refusal.
 * @param reason Why.
 * @param message The sentence to show; default the client's own sentence for the reason.
 * @returns The refusal.
 */
function refusedResult(reason: GameClientRefusalReason, message: string = REASON_MESSAGES[reason]): GameClientResult<unknown> {
    return { status: "refused", reason, message };
}
