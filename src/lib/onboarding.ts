/**
 * Side effects triggered right after a new member record is created.
 * Platform access (Discord and GitHub invites) is not handled here: it comes
 * from the confirmed diff of the member change.
 */
export async function runOnboardingAutomations(): Promise<void> {
  await addToMailingGroup();
}

/**
 * TODO: target system for the onboarding "grupka" (mailing list / Google
 * Group) is not decided yet — see PLAN.md. Intentional no-op until then.
 */
async function addToMailingGroup(): Promise<void> {
  // no-op
}
