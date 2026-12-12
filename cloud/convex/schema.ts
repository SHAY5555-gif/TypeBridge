import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  demoRewriteBudget: defineTable({ utcDay: v.number(), count: v.number() }),

  users: defineTable({
    googleSub: v.string(),
    email: v.string(),
    name: v.string(),
    picture: v.string(),
    isOwner: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_sub", ["googleSub"])
    .index("by_email", ["email"]),

  userKeys: defineTable({
    userId: v.id("users"),
    iv: v.string(),
    tag: v.string(),
    data: v.string(),
    updatedAt: v.number(),
  }).index("by_user", ["userId"]),

  authTickets: defineTable({
    state: v.string(),
    clientChallenge: v.string(),
    userId: v.id("users"),
    expiresAt: v.number(),
    consumed: v.boolean(),
    createdAt: v.number(),
  }).index("by_state", ["state"]),

  devices: defineTable({
    userId: v.optional(v.id("users")),
    installationId: v.string(),
    kind: v.union(v.literal("desktop"), v.literal("phone")),
    name: v.string(),
    tokenHash: v.string(),
    deliveryPublicKey: v.optional(v.string()),
    delegationsRevokedAt: v.optional(v.number()),
    paused: v.boolean(),
    lastSeenAt: v.number(),
    createdAt: v.number(),
    revokedAt: v.optional(v.number()),
  })
    .index("by_user", ["userId"])
    .index("by_token_hash", ["tokenHash"])
    .index("by_installation", ["installationId"]),

  pairInvites: defineTable({
    inviteHash: v.string(),
    hostDeviceId: v.id("devices"),
    hostUserId: v.optional(v.id("users")),
    hostName: v.string(),
    defaultTtl: v.union(v.literal("3h"), v.literal("24h"), v.literal("permanent")),
    expiresAt: v.number(),
    claimedAt: v.optional(v.number()),
    createdAt: v.number(),
  }).index("by_invite_hash", ["inviteHash"]),

  guestSessions: defineTable({
    hostDeviceId: v.id("devices"),
    hostUserId: v.optional(v.id("users")),
    hostName: v.string(),
    guestUserId: v.optional(v.id("users")),
    guestInstallationId: v.string(),
    guestDeviceName: v.string(),
    tokenHash: v.string(),
    ttlKind: v.union(v.literal("3h"), v.literal("24h"), v.literal("permanent")),
    createdAt: v.number(),
    expiresAt: v.optional(v.number()),
    revokedAt: v.optional(v.number()),
    revokedBy: v.optional(v.string()),
    lastSeenAt: v.number(),
  })
    .index("by_token_hash", ["tokenHash"])
    .index("by_host_device", ["hostDeviceId"])
    .index("by_guest_user", ["guestUserId"]),

  deliveries: defineTable({
    requestId: v.string(),
    senderKey: v.string(),
    senderDeviceId: v.optional(v.id("devices")),
    senderName: v.string(),
    targetDeviceId: v.id("devices"),
    guestSessionId: v.optional(v.id("guestSessions")),
    text: v.string(),
    fingerprint: v.string(),
    state: v.union(
      v.literal("queued"),
      v.literal("claimed"),
      v.literal("inserted"),
      v.literal("blocked"),
      v.literal("uncertain"),
      v.literal("expired")
    ),
    reason: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_sender_request", ["senderKey", "requestId"])
    .index("by_target_state", ["targetDeviceId", "state"]),

  transcripts: defineTable({
    userId: v.id("users"),
    deviceId: v.optional(v.id("devices")),
    requestId: v.string(),
    text: v.string(),
    transcript: v.string(),
    language: v.string(),
    mode: v.string(),
    model: v.string(),
    source: v.string(),
    createdAt: v.number(),
  })
    .index("by_user_created", ["userId", "createdAt"])
    .index("by_user_request", ["userId", "requestId"]),
});
