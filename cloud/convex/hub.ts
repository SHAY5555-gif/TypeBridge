import { internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";

const TTL_DURATIONS_MS: Record<"3h" | "24h" | "permanent", number | undefined> = {
  "3h": 3 * 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  permanent: undefined,
};

export const upsertUserAndCreateAuthTicket = internalMutation({
  args: {
    googleSub: v.string(),
    email: v.string(),
    name: v.string(),
    picture: v.string(),
    isOwner: v.boolean(),
    state: v.string(),
    clientChallenge: v.string(),
    expiresAt: v.number(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const normalizedEmail = args.email.trim().toLowerCase();
    const user = await ctx.db
      .query("users")
      .withIndex("by_sub", (q) => q.eq("googleSub", args.googleSub))
      .unique();
    const existingEmail = await ctx.db.query("users")
      .withIndex("by_email", (q) => q.eq("email", normalizedEmail)).unique();
    if (existingEmail && existingEmail.googleSub !== args.googleSub) {
      return { error: "ACCOUNT_RECOVERY_REQUIRED" };
    }
    let userId;
    if (user) {
      await ctx.db.patch(user._id, {
        email: normalizedEmail,
        name: args.name,
        picture: args.picture,
        isOwner: args.isOwner,
        updatedAt: args.now,
      });
      userId = user._id;
    } else {
      userId = await ctx.db.insert("users", {
        googleSub: args.googleSub,
        email: normalizedEmail,
        name: args.name,
        picture: args.picture,
        isOwner: args.isOwner,
        createdAt: args.now,
        updatedAt: args.now,
      });
    }

    const existingTicket = await ctx.db
      .query("authTickets")
      .withIndex("by_state", (q) => q.eq("state", args.state))
      .unique();
    if (existingTicket) {
      await ctx.db.patch(existingTicket._id, {
        clientChallenge: args.clientChallenge,
        userId,
        expiresAt: args.expiresAt,
        consumed: false,
        createdAt: args.now,
      });
    } else {
      await ctx.db.insert("authTickets", {
        state: args.state,
        clientChallenge: args.clientChallenge,
        userId,
        expiresAt: args.expiresAt,
        consumed: false,
        createdAt: args.now,
      });
    }
    return { userId };
  },
});

export const consumeAuthTicketAndRegisterDevice = internalMutation({
  args: {
    state: v.string(),
    expectedChallenge: v.string(),
    previousTokenHash: v.optional(v.string()),
    installationId: v.string(),
    kind: v.union(v.literal("desktop"), v.literal("phone")),
    deviceName: v.string(),
    tokenHash: v.string(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const ticket = await ctx.db
      .query("authTickets")
      .withIndex("by_state", (q) => q.eq("state", args.state))
      .unique();
    if (!ticket) {
      return { ok: false as const, error: "TICKET_NOT_FOUND" };
    }
    if (ticket.consumed) {
      return { ok: false as const, error: "TICKET_USED" };
    }
    if (ticket.expiresAt <= args.now) {
      return { ok: false as const, error: "TICKET_EXPIRED" };
    }
    if (ticket.clientChallenge !== args.expectedChallenge) {
      return { ok: false as const, error: "PKCE_MISMATCH" };
    }

    await ctx.db.patch(ticket._id, { consumed: true });

    let installationId = args.installationId;
    const lookup = (id: string) => ctx.db.query("devices")
      .withIndex("by_installation", q => q.eq("installationId", id)).unique();
    let existingDevice = await lookup(installationId);
    if (existingDevice && existingDevice.userId !== ticket.userId &&
        (existingDevice.userId || existingDevice.revokedAt || existingDevice.tokenHash !== args.previousTokenHash)) {
      installationId = "scoped/" + ticket.userId + "/" + installationId;
      existingDevice = await lookup(installationId);
    }

    let deviceId;
    if (existingDevice) {
      await ctx.db.patch(existingDevice._id, {
        userId: ticket.userId,
        kind: args.kind,
        name: args.deviceName,
        tokenHash: args.tokenHash,
        paused: false,
        lastSeenAt: args.now,
        revokedAt: undefined,
        delegationsRevokedAt: existingDevice.revokedAt ?? existingDevice.delegationsRevokedAt,
      });
      deviceId = existingDevice._id;
    } else {
      deviceId = await ctx.db.insert("devices", {
        userId: ticket.userId,
        installationId,
        kind: args.kind,
        name: args.deviceName,
        tokenHash: args.tokenHash,
        paused: false,
        lastSeenAt: args.now,
        createdAt: args.now,
      });
    }

    const user = await ctx.db.get(ticket.userId);
    const device = await ctx.db.get(deviceId);
    return { ok: true as const, user, device };
  },
});

export const registerOrUpdateHostDevice = internalMutation({
  args: {
    installationId: v.string(),
    deviceName: v.string(),
    tokenHash: v.string(),
    userId: v.optional(v.id("users")),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("devices")
      .withIndex("by_installation", (q) => q.eq("installationId", args.installationId))
      .unique();

    if (existing && (!args.userId || args.userId !== existing.userId || existing.kind !== "desktop")) {
      return { error: "INSTALLATION_IN_USE" };
    }
    let deviceId;
    if (existing) {
      await ctx.db.patch(existing._id, {
        name: args.deviceName,
        kind: "desktop",
        tokenHash: args.tokenHash,
        paused: false,
        lastSeenAt: args.now,
        revokedAt: undefined,
        delegationsRevokedAt: existing.revokedAt ?? existing.delegationsRevokedAt,
        ...(args.userId ? { userId: args.userId } : {}),
      });
      deviceId = existing._id;
    } else {
      deviceId = await ctx.db.insert("devices", {
        userId: args.userId,
        installationId: args.installationId,
        kind: "desktop",
        name: args.deviceName,
        tokenHash: args.tokenHash,
        paused: false,
        lastSeenAt: args.now,
        createdAt: args.now,
      });
    }
    const device = await ctx.db.get(deviceId);
    const user = device?.userId ? await ctx.db.get(device.userId) : null;
    return { device, user };
  },
});

export const authenticateToken = internalQuery({
  args: {
    tokenHash: v.string(),
    guestTokenHash: v.optional(v.string()),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const device = await ctx.db
      .query("devices")
      .withIndex("by_token_hash", (q) => q.eq("tokenHash", args.tokenHash))
      .unique();

    if (device && !device.revokedAt) {
      const user = device.userId ? await ctx.db.get(device.userId) : null;
      let guestSession = null;
      let guestHostDevice = null;
      if (args.guestTokenHash) {
        const gs = await ctx.db
          .query("guestSessions")
          .withIndex("by_token_hash", (q) => q.eq("tokenHash", args.guestTokenHash!))
          .unique();
        if (gs) {
          guestSession = gs;
          guestHostDevice = await ctx.db.get(gs.hostDeviceId);
        }
      }
      return {
        kind: "device" as const,
        device,
        user,
        guestSession,
        guestHostDevice,
      };
    }

    let guestSession = await ctx.db
      .query("guestSessions")
      .withIndex("by_token_hash", (q) => q.eq("tokenHash", args.tokenHash))
      .unique();
    if (!guestSession && args.guestTokenHash) {
      guestSession = await ctx.db
        .query("guestSessions")
        .withIndex("by_token_hash", (q) => q.eq("tokenHash", args.guestTokenHash!))
        .unique();
    }
    if (guestSession) {
      const hostDevice = await ctx.db.get(guestSession.hostDeviceId);
      const guestUser = guestSession.guestUserId
        ? await ctx.db.get(guestSession.guestUserId)
        : null;
      const hostUser = guestSession.hostUserId
        ? await ctx.db.get(guestSession.hostUserId)
        : null;
      return {
        kind: "guest" as const,
        guestSession,
        hostDevice,
        guestUser,
        hostUser,
      };
    }

    return null;
  },
});

export const logoutDevice = internalMutation({
  args: {
    deviceId: v.id("devices"),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    await ctx.db.patch(args.deviceId, { revokedAt: args.now, delegationsRevokedAt: args.now });
    return { ok: true };
  },
});

export const revokeDevice = internalMutation({
  args: {
    ownerUserId: v.id("users"),
    targetDeviceId: v.id("devices"),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const target = await ctx.db.get(args.targetDeviceId);
    if (!target || target.userId !== args.ownerUserId) {
      return { ok: false as const, error: "DEVICE_NOT_FOUND" };
    }
    await ctx.db.patch(target._id, { revokedAt: args.now, delegationsRevokedAt: args.now });
    return { ok: true as const };
  },
});

export const getUserKeys = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("userKeys")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();
  },
});

export const setUserKeys = internalMutation({
  args: {
    userId: v.id("users"),
    iv: v.string(),
    tag: v.string(),
    data: v.string(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("userKeys")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();
    if (existing) {
      await ctx.db.patch(existing._id, {
        iv: args.iv,
        tag: args.tag,
        data: args.data,
        updatedAt: args.now,
      });
    } else {
      await ctx.db.insert("userKeys", {
        userId: args.userId,
        iv: args.iv,
        tag: args.tag,
        data: args.data,
        updatedAt: args.now,
      });
    }
    return { ok: true };
  },
});

export const listUserDevicesAndGuests = internalQuery({
  args: {
    userId: v.optional(v.id("users")),
    hostDeviceId: v.optional(v.id("devices")),
    guestSessionId: v.optional(v.id("guestSessions")),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const devices = args.userId
      ? (
          await ctx.db
            .query("devices")
            .withIndex("by_user", (q) => q.eq("userId", args.userId!))
            .collect()
        ).filter((d) => !d.revokedAt)
      : [];

    const hostedMap = new Map<string, any>();
    if (args.hostDeviceId) {
      const host = await ctx.db.get(args.hostDeviceId);
      const rows = await ctx.db
        .query("guestSessions")
        .withIndex("by_host_device", (q) => q.eq("hostDeviceId", args.hostDeviceId!))
        .collect();
      for (const row of rows) {
        if (host && !host.revokedAt && row.createdAt > (host.delegationsRevokedAt ?? 0) && !row.revokedAt && (!row.expiresAt || row.expiresAt > args.now)) {
          hostedMap.set(row._id, row);
        }
      }
    }

    let activeGuest = args.guestSessionId ? await ctx.db.get(args.guestSessionId) : null;
    const guestHost = activeGuest ? await ctx.db.get(activeGuest.hostDeviceId) : null;
    if (activeGuest && (!guestHost || guestHost.revokedAt || activeGuest.createdAt <= (guestHost.delegationsRevokedAt ?? 0) || activeGuest.revokedAt || (activeGuest.expiresAt && activeGuest.expiresAt <= args.now))) {
      activeGuest = null;
    }

    return {
      devices,
      hostedGuests: Array.from(hostedMap.values()),
      activeGuest,
    };
  },
});

export const createPairInvite = internalMutation({
  args: {
    hostDeviceId: v.id("devices"),
    hostName: v.string(),
    inviteHash: v.string(),
    defaultTtl: v.union(v.literal("3h"), v.literal("24h"), v.literal("permanent")),
    expiresAt: v.number(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const hostDevice = await ctx.db.get(args.hostDeviceId);
    if (!hostDevice || hostDevice.revokedAt) {
      return { ok: false as const, error: "HOST_DEVICE_NOT_FOUND" };
    }
    await ctx.db.patch(hostDevice._id, {
      lastSeenAt: args.now,
      name: args.hostName || hostDevice.name,
    });
    const inviteId = await ctx.db.insert("pairInvites", {
      inviteHash: args.inviteHash,
      hostDeviceId: hostDevice._id,
      hostUserId: hostDevice.userId,
      hostName: args.hostName || hostDevice.name,
      defaultTtl: args.defaultTtl,
      expiresAt: args.expiresAt,
      createdAt: args.now,
    });
    return {
      ok: true as const,
      inviteId,
      hostDevice,
    };
  },
});

export const claimPairInvite = internalMutation({
  args: {
    inviteHash: v.string(),
    ttlKind: v.union(v.literal("3h"), v.literal("24h"), v.literal("permanent")),
    guestInstallationId: v.string(),
    guestDeviceName: v.string(),
    guestUserId: v.optional(v.id("users")),
    tokenHash: v.string(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const invite = await ctx.db
      .query("pairInvites")
      .withIndex("by_invite_hash", (q) => q.eq("inviteHash", args.inviteHash))
      .unique();
    if (!invite) {
      return { ok: false as const, error: "INVITE_NOT_FOUND" };
    }
    if (invite.claimedAt) {
      return { ok: false as const, error: "INVITE_ALREADY_USED" };
    }
    if (invite.expiresAt <= args.now) {
      return { ok: false as const, error: "INVITE_EXPIRED" };
    }
    const hostDevice = await ctx.db.get(invite.hostDeviceId);
    if (!hostDevice || hostDevice.revokedAt || invite.createdAt <= (hostDevice.delegationsRevokedAt ?? 0)) {
      return { ok: false as const, error: "HOST_DEVICE_NOT_FOUND" };
    }

    await ctx.db.patch(invite._id, { claimedAt: args.now });

    const existingSessions = await ctx.db
      .query("guestSessions")
      .withIndex("by_host_device", (q) => q.eq("hostDeviceId", hostDevice._id))
      .collect();
    for (const s of existingSessions) {
      if (!s.revokedAt && s.guestInstallationId === args.guestInstallationId) {
        await ctx.db.patch(s._id, { revokedAt: args.now, revokedBy: "replaced" });
      }
    }

    const durationMs = TTL_DURATIONS_MS[args.ttlKind];
    const expiresAt = durationMs !== undefined ? args.now + durationMs : undefined;
    const sessionId = await ctx.db.insert("guestSessions", {
      hostDeviceId: hostDevice._id,
      hostUserId: invite.hostUserId ?? hostDevice.userId,
      hostName: invite.hostName || hostDevice.name,
      guestUserId: args.guestUserId,
      guestInstallationId: args.guestInstallationId,
      guestDeviceName: args.guestDeviceName,
      tokenHash: args.tokenHash,
      ttlKind: args.ttlKind,
      createdAt: args.now,
      expiresAt,
      lastSeenAt: args.now,
    });
    const session = await ctx.db.get(sessionId);
    return { ok: true as const, session, hostDevice };
  },
});

export const disconnectGuestSession = internalMutation({
  args: {
    sessionId: v.optional(v.id("guestSessions")),
    callerUserId: v.optional(v.id("users")),
    callerDeviceId: v.optional(v.id("devices")),
    callerGuestSessionId: v.optional(v.id("guestSessions")),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const targetId = args.sessionId ?? args.callerGuestSessionId;
    if (!targetId) {
      return { ok: false as const, error: "SESSION_NOT_FOUND" };
    }
    const session = await ctx.db.get(targetId);
    if (!session) {
      return { ok: false as const, error: "SESSION_NOT_FOUND" };
    }

    const isHost =
      (args.callerDeviceId && session.hostDeviceId === args.callerDeviceId) ||
      (args.callerUserId && session.hostUserId === args.callerUserId);
    const isGuest =
      (args.callerGuestSessionId && session._id === args.callerGuestSessionId) ||
      (args.callerUserId && session.guestUserId === args.callerUserId);

    if (!isHost && !isGuest) {
      return { ok: false as const, error: "FORBIDDEN" };
    }

    if (!session.revokedAt) {
      await ctx.db.patch(session._id, {
        revokedAt: args.now,
        revokedBy: isHost ? "host" : "guest",
      });
    }

    const queued = await ctx.db
      .query("deliveries")
      .withIndex("by_target_state", (q) =>
        q.eq("targetDeviceId", session.hostDeviceId).eq("state", "queued")
      )
      .collect();
    for (const d of queued) {
      if (d.guestSessionId === session._id) {
        await ctx.db.patch(d._id, {
          state: "expired",
          reason: "GUEST_SESSION_REVOKED",
          updatedAt: args.now,
        });
      }
    }

    const updated = await ctx.db.get(session._id);
    return { ok: true as const, session: updated };
  },
});

export const registerDeliveryKey = internalMutation({
  args: { deviceId: v.id("devices"), publicKey: v.string() },
  handler: async (ctx, { deviceId, publicKey }) => {
    const device = await ctx.db.get(deviceId);
    if (!device || device.revokedAt || (device.deliveryPublicKey && device.deliveryPublicKey !== publicKey)) return false;
    if (!device.deliveryPublicKey) await ctx.db.patch(deviceId, { deliveryPublicKey: publicKey });
    return true;
  },
});

export const enqueueDelivery = internalMutation({
  args: {
    requestId: v.string(),
    senderKey: v.string(),
    senderDeviceId: v.optional(v.id("devices")),
    senderName: v.string(),
    targetDeviceId: v.id("devices"),
    guestSessionId: v.optional(v.id("guestSessions")),
    text: v.string(),
    fingerprint: v.string(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    if (!/^[a-f0-9]{64}$/.test(args.text) || !/^handoff:[a-f0-9]{64}$/.test(args.fingerprint)) {
      throw new Error("PRIVATE_HANDOFF_REQUIRED");
    }
    const existing = await ctx.db
      .query("deliveries")
      .withIndex("by_sender_request", (q) =>
        q.eq("senderKey", args.senderKey).eq("requestId", args.requestId)
      )
      .unique();
    if (existing) {
      const targetDevice = await ctx.db.get(existing.targetDeviceId);
      return { ok: true as const, duplicate: true, delivery: existing, targetDevice };
    }

    if (args.guestSessionId) {
      const guest = await ctx.db.get(args.guestSessionId);
      if (!guest) {
        return { ok: false as const, error: "GUEST_SESSION_NOT_FOUND" };
      }
      if (guest.revokedAt) {
        return { ok: false as const, error: "GUEST_SESSION_REVOKED" };
      }
      if (guest.expiresAt && guest.expiresAt <= args.now) {
        return { ok: false as const, error: "GUEST_SESSION_EXPIRED" };
      }
      await ctx.db.patch(guest._id, { lastSeenAt: args.now });
    }

    const targetDevice = await ctx.db.get(args.targetDeviceId);
    if (!targetDevice || targetDevice.revokedAt) {
      return { ok: false as const, error: "TARGET_DEVICE_NOT_FOUND" };
    }

    const deliveryId = await ctx.db.insert("deliveries", {
      requestId: args.requestId,
      senderKey: args.senderKey,
      senderDeviceId: args.senderDeviceId,
      senderName: args.senderName,
      targetDeviceId: args.targetDeviceId,
      guestSessionId: args.guestSessionId,
      text: args.text,
      fingerprint: args.fingerprint,
      state: "queued",
      createdAt: args.now,
      updatedAt: args.now,
    });
    const delivery = await ctx.db.get(deliveryId);
    return { ok: true as const, duplicate: false, delivery, targetDevice };
  },
});

export const getDeliveryByRequest = internalQuery({
  args: {
    senderKey: v.string(),
    requestId: v.string(),
  },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("deliveries")
      .withIndex("by_sender_request", (q) =>
        q.eq("senderKey", args.senderKey).eq("requestId", args.requestId)
      )
      .unique();
  },
});

export const pollDeviceQueue = internalMutation({
  args: {
    deviceId: v.id("devices"),
    paused: v.boolean(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const device = await ctx.db.get(args.deviceId);
    if (!device || device.revokedAt) {
      return { ok: false as const, error: "DEVICE_NOT_FOUND", delivery: null };
    }
    await ctx.db.patch(device._id, {
      lastSeenAt: args.now,
      paused: args.paused,
    });
    if (args.paused) {
      return { ok: true as const, delivery: null };
    }

    for (const stateKind of ["inserted", "blocked", "expired", "claimed", "uncertain"] as const) {
      const stale = await ctx.db
        .query("deliveries")
        .withIndex("by_target_state", (q) =>
          q.eq("targetDeviceId", device._id).eq("state", stateKind)
        )
        .collect();
      for (const oldItem of stale) {
        if (args.now - oldItem.updatedAt > 120_000) {
          await ctx.db.delete(oldItem._id);
        }
      }
    }

    const queued = await ctx.db
      .query("deliveries")
      .withIndex("by_target_state", (q) =>
        q.eq("targetDeviceId", device._id).eq("state", "queued")
      )
      .collect();
    queued.sort((a, b) => a.createdAt - b.createdAt);

    for (const item of queued) {
      if (args.now - item.createdAt > 120_000) {
        await ctx.db.delete(item._id);
        continue;
      }
      if (item.guestSessionId) {
        const guest = await ctx.db.get(item.guestSessionId);
        if (!guest || guest.revokedAt || guest.createdAt <= (device.delegationsRevokedAt ?? 0) || (guest.expiresAt && guest.expiresAt <= args.now)) {
          await ctx.db.delete(item._id);
          continue;
        }
      }
      await ctx.db.patch(item._id, {
        state: "claimed",
        updatedAt: args.now,
      });
      const claimed = await ctx.db.get(item._id);
      return { ok: true as const, delivery: claimed };
    }

    return { ok: true as const, delivery: null };
  },
});

export const purgeDelivery = internalMutation({
  args: {
    deliveryId: v.optional(v.id("deliveries")),
    senderKey: v.optional(v.string()),
    requestId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    let target = args.deliveryId ? await ctx.db.get(args.deliveryId) : null;
    if (!target && args.senderKey && args.requestId) {
      target = await ctx.db
        .query("deliveries")
        .withIndex("by_sender_request", (q) =>
          q.eq("senderKey", args.senderKey!).eq("requestId", args.requestId!)
        )
        .unique();
    }
    if (target) {
      await ctx.db.delete(target._id);
      return { ok: true as const, deleted: true };
    }
    return { ok: true as const, deleted: false };
  },
});

export const ackDelivery = internalMutation({
  args: {
    deviceId: v.id("devices"),
    deliveryId: v.optional(v.id("deliveries")),
    requestId: v.string(),
    senderKey: v.optional(v.string()),
    receiptKey: v.optional(v.string()),
    state: v.union(v.literal("inserted"), v.literal("blocked"), v.literal("uncertain")),
    reason: v.optional(v.string()),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    let delivery = args.deliveryId ? await ctx.db.get(args.deliveryId) : null;
    if (!delivery && args.senderKey) {
      delivery = await ctx.db
        .query("deliveries")
        .withIndex("by_sender_request", (q) =>
          q.eq("senderKey", args.senderKey!).eq("requestId", args.requestId)
        )
        .unique();
    }
    if (!delivery) {
      const claimed = await ctx.db
        .query("deliveries")
        .withIndex("by_target_state", (q) =>
          q.eq("targetDeviceId", args.deviceId).eq("state", "claimed")
        )
        .collect();
      const matches = claimed.filter((d) => d.requestId === args.requestId
        && (!args.receiptKey || d.fingerprint === "handoff:" + args.receiptKey));
      delivery = matches.length === 1 ? matches[0] : null;
    }
    if (!delivery || delivery.targetDeviceId !== args.deviceId) {
      return { ok: false as const, error: "DELIVERY_NOT_FOUND" };
    }
    await ctx.db.patch(delivery._id, {
      state: args.state,
      reason: args.reason,
      updatedAt: args.now,
    });
    if (args.state === "uncertain") {
      await ctx.scheduler.runAfter(120_000, internal.hub.purgeDelivery, { deliveryId: delivery._id });
    }
    const updated = await ctx.db.get(delivery._id);
    return { ok: true as const, delivery: updated };
  },
});

export const recordOwnerTranscript = internalMutation({
  args: {
    ownerSubject: v.string(),
    userId: v.id("users"),
    deviceId: v.id("devices"),
    requestId: v.string(),
    text: v.string(),
    transcript: v.string(),
    language: v.string(),
    mode: v.string(),
    model: v.string(),
    source: v.string(),
    now: v.number(),
  },
  handler: async (ctx, args) => {
    const [user, device] = await Promise.all([ctx.db.get(args.userId), ctx.db.get(args.deviceId)]);
    if (!args.ownerSubject || !user || user.googleSub !== args.ownerSubject || !device || device.revokedAt || device.userId !== user._id) {
      throw new Error("OWNER_DEVICE_REQUIRED");
    }
    const existing = await ctx.db
      .query("transcripts")
      .withIndex("by_user_request", (q) =>
        q.eq("userId", args.userId).eq("requestId", args.requestId)
      )
      .unique();
    if (existing) {
      return { ok: true, id: existing._id };
    }
    const id = await ctx.db.insert("transcripts", {
      userId: args.userId,
      deviceId: args.deviceId,
      requestId: args.requestId,
      text: args.text,
      transcript: args.transcript,
      language: args.language,
      mode: args.mode,
      model: args.model,
      source: args.source,
      createdAt: args.now,
    });
    return { ok: true, id };
  },
});


// This table is used only by the isolated demo service and contains no content or identifiers.
export const reserveDemoRewrite = internalMutation({
  args: {},
  handler: async ctx => {
    const utcDay = Math.floor(Date.now() / 86_400_000);
    const budget = await ctx.db.query("demoRewriteBudget").unique();
    const count = budget?.utcDay === utcDay ? budget.count : 0;
    if (count >= 20) return false;
    const next = { utcDay, count: count + 1 };
    if (budget) await ctx.db.patch(budget._id, next);
    else await ctx.db.insert("demoRewriteBudget", next);
    return true;
  },
});
