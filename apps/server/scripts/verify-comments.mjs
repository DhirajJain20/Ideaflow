import assert from "node:assert/strict";

const API_URL = process.env.API_URL ?? "http://localhost:4000";
const CLIENT_URL = process.env.CLIENT_URL ?? "http://localhost:5173";

async function api(path, { method = "GET", token, body } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers["Content-Type"] = "application/json";

  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  return { status: res.status, body: json };
}

// 1. Fresh eval session
const sessionRes = await api("/api/eval/session", { method: "POST" });
assert.equal(sessionRes.status, 201);
const { board_id, owner_token, editor_token, commenter_token, viewer_token } =
  sessionRes.body;

// 2. Post 1 sticky note as owner
const stickyRes = await api(`/api/boards/${board_id}/objects`, {
  method: "POST",
  token: owner_token,
  body: {
    type: "sticky",
    x: 240,
    y: 180,
    w: 220,
    h: 160,
    text: "Review this architecture box",
    color: "#FEF08A",
  },
});
assert.equal(stickyRes.status, 201);
const stickyId = stickyRes.body.id;

// 3. List board members to get real mentionable names/emails
const membersRes = await api(`/api/boards/${board_id}/members`, {
  token: commenter_token,
});
assert.equal(membersRes.status, 200);
const ownerMember = membersRes.body.members.find((m) => m.role === "owner");
const commenterMember = membersRes.body.members.find(
  (m) => m.role === "commenter"
);
assert.ok(ownerMember && commenterMember);
console.log(
  `MEMBERS_OK (count=${membersRes.body.members.length}, ownerName="${ownerMember.name}")`
);

// 4. Post a comment as commenter mentioning owner
const commentRes = await api(`/api/boards/${board_id}/comments`, {
  method: "POST",
  token: commenter_token,
  body: {
    objectId: stickyId,
    body: `@${ownerMember.name} please review this box`,
  },
});
assert.equal(commentRes.status, 201, `Comment POST status=${commentRes.status}`);
assert.ok(
  commentRes.body.mentionedUserIds.includes(ownerMember.userId),
  "Expected owner to be in mentionedUserIds"
);
const parentCommentId = commentRes.body.comment.id;
console.log(`COMMENT_WITH_MENTION_OK (id=${parentCommentId})`);

// Reply as editor (should notify commenter as parent author)
const replyRes = await api(`/api/boards/${board_id}/comments`, {
  method: "POST",
  token: editor_token,
  body: {
    parentId: parentCommentId,
    body: "Looks good to me — ready for review!",
  },
});
assert.equal(replyRes.status, 201, `Reply POST status=${replyRes.status}`);
assert.equal(replyRes.body.comment.objectId, stickyId);
console.log(`REPLY_OK (id=${replyRes.body.comment.id})`);

// 5. Verify viewer gets 403 on POST and PATCH
const viewerPost = await api(`/api/boards/${board_id}/comments`, {
  method: "POST",
  token: viewer_token,
  body: { objectId: stickyId, body: "Should be blocked" },
});
assert.equal(viewerPost.status, 403, `Expected 403 for viewer POST, got ${viewerPost.status}`);

const viewerPatch = await api(
  `/api/boards/${board_id}/comments/${parentCommentId}`,
  {
    method: "PATCH",
    token: viewer_token,
    body: { resolved: true },
  }
);
assert.equal(viewerPatch.status, 403, `Expected 403 for viewer PATCH, got ${viewerPatch.status}`);
console.log("VIEWER_403_OK");

// 6. Verify owner received notification linking to comment/object
const notifRes = await api("/api/notifications", { token: owner_token });
assert.equal(notifRes.status, 200);
assert.ok(notifRes.body.unreadCount >= 1, "Expected owner unreadCount >= 1");
const linkedNotif = notifRes.body.notifications.find(
  (n) => n.commentId === parentCommentId
);
assert.ok(linkedNotif, "Expected owner notification linked to commenter's comment");
assert.equal(linkedNotif.boardId, board_id);
assert.equal(linkedNotif.objectId, stickyId);
console.log(
  `OWNER_NOTIFICATIONS_OK (unreadCount=${notifRes.body.unreadCount}, objectId=${linkedNotif.objectId})`
);

// Also verify commenter got reply notification
const commenterNotifRes = await api("/api/notifications", {
  token: commenter_token,
});
assert.equal(commenterNotifRes.status, 200);
assert.ok(commenterNotifRes.body.unreadCount >= 1);
console.log(
  `COMMENTER_REPLY_NOTIFICATION_OK (unreadCount=${commenterNotifRes.body.unreadCount})`
);

// Verify threaded GET returns reply nested inside parent
const threadsRes = await api(
  `/api/boards/${board_id}/comments?objectId=${stickyId}`,
  { token: viewer_token }
);
assert.equal(threadsRes.status, 200);
assert.equal(threadsRes.body.comments.length, 1);
assert.equal(threadsRes.body.comments[0].replies.length, 1);
console.log("THREADED_GET_OK (1 thread, 1 reply)");

console.log(`\nOwner URL: ${CLIENT_URL}/board/${board_id}?token=${owner_token}`);
console.log(`Commenter URL: ${CLIENT_URL}/board/${board_id}?token=${commenter_token}`);
console.log(`Viewer URL: ${CLIENT_URL}/board/${board_id}?token=${viewer_token}`);
