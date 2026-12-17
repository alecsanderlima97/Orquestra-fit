export type InvitationLoginMethod = "email_password" | "google" | "username";

type InvitationIdentity = {
  loginMethod?: InvitationLoginMethod | null;
  invitedEmail?: string | null;
  invitedUsername?: string | null;
};

type SignedInIdentity = {
  email?: string | null;
  displayName?: string | null;
  providers?: string[];
  signInProvider?: string | null;
};

/** Convites novos limitam a conta à identidade escolhida; convites antigos mantêm a regra anterior. */
export function invitationIdentityMatches(invitation: InvitationIdentity, user: SignedInIdentity) {
  if (invitation.loginMethod === "username") {
    const username = invitation.invitedUsername?.trim();
    if (!username) return false;
    const expected = username.trim().toLowerCase();
    return user.email?.toLowerCase() === `${expected}@accounts.orquestra-fit.local`;
  }
  if (invitation.invitedEmail && user.email?.trim().toLowerCase() !== invitation.invitedEmail.trim().toLowerCase()) return false;
  if (invitation.loginMethod === "google" && user.signInProvider !== "google.com") return false;
  if (invitation.loginMethod === "email_password" && user.signInProvider !== "password") return false;
  return true;
}
