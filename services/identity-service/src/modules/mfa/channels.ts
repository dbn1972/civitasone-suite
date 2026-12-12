/**
 * DEF-61: MFA delivery-channel registry.
 *
 * Only TOTP is deliverable today (the authenticator app derives codes locally).
 * There is NO sms/email sender implementation anywhere in this service, so
 * enabling those methods silently produced an MFA config whose codes are never
 * delivered (a false success). A channel is accepted ONLY when it has a
 * registered sender; sms/email stay rejected (fail closed) until one is built
 * and added to MFA_CHANNEL_SENDERS.
 */
export type MfaMethod = "totp" | "sms" | "email";

/** Methods that have a real delivery path. totp needs no sender (local code). */
const MFA_CHANNEL_SENDERS: Readonly<Record<MfaMethod, boolean>> = {
  totp: true,
  sms: false,
  email: false,
};

export function isMfaChannelDeliverable(method: string): boolean {
  return Object.prototype.hasOwnProperty.call(MFA_CHANNEL_SENDERS, method) && MFA_CHANNEL_SENDERS[method as MfaMethod];
}
