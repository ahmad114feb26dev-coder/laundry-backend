export const PAKISTAN_PHONE_REGEX = /^\+923\d{9}$/;

export function isValidPakistanPhone(phone) {
  return typeof phone === 'string' && PAKISTAN_PHONE_REGEX.test(phone.trim());
}
