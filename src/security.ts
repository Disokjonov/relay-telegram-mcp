export function isOwner(req: Request, env: { RELAY_OWNER_EMAIL?: string }) {
  const expected = env.RELAY_OWNER_EMAIL?.trim().toLowerCase();
  const email = req.headers.get("oai-authenticated-user-email")?.trim().toLowerCase();
  const id = req.headers.get("oai-authenticated-user-id")?.trim();
  return Boolean(expected && id && email === expected);
}
