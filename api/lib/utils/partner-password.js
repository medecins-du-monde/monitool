import crypto from 'crypto';
import {promisify} from 'util';

const scrypt = promisify(crypto.scrypt);

const OPTIONS = {N: 16384, r: 8, p: 5};
const SALT_LENGTH = 16;
const KEY_LENGTH = 32;

// The cost parameters are part of the stored value, so that they can be told apart if we raise them.
//
// These are plain scrypt hashes, sha1 is not involved: the prefix is there for API versions that only
// know the legacy format. They hash again any password that does not start with "sha1" when saving a
// project, so rolling back to one of them would destroy the passwords of partners.
const SCRYPT_PREFIX = 'sha1-scrypt';
const SCRYPT_FORMAT = /^sha1-scrypt\$16384\$8\$5\$([0-9a-f]{32})\$([0-9a-f]{64})$/;

// Format of the password-hash package, which was used before: one round of salted HMAC-SHA1.
const LEGACY_FORMAT = /^sha1\$([^$]+)\$(?:1\$)?([0-9a-f]{40})$/;

const format = (salt, key) =>
	[SCRYPT_PREFIX, OPTIONS.N, OPTIONS.r, OPTIONS.p, salt.toString('hex'), key.toString('hex')].join('$');

/**
 * Tell a stored hash from a password that was just typed by a project owner.
 */
export function isHashed(password) {
	return password.startsWith('sha1$') || SCRYPT_FORMAT.test(password);
}

/**
 * Tell if a stored hash should be replaced the next time we know the matching password.
 */
export function needsUpgrade(hash) {
	return !SCRYPT_FORMAT.test(hash);
}

export async function hashPassword(password) {
	const salt = crypto.randomBytes(SALT_LENGTH);
	return format(salt, await scrypt(password, salt, KEY_LENGTH, OPTIONS));
}

/**
 * Blocks the event loop for a moment: only meant for model constructors, when a password is set.
 */
export function hashPasswordSync(password) {
	const salt = crypto.randomBytes(SALT_LENGTH);
	return format(salt, crypto.scryptSync(password, salt, KEY_LENGTH, OPTIONS));
}

/**
 * Check a password against a stored hash, in the current or legacy format.
 */
export async function verifyPassword(password, hash) {
	if (typeof password !== 'string' || !password || typeof hash !== 'string')
		return false;

	let match = hash.match(SCRYPT_FORMAT);
	if (match) {
		const key = await scrypt(password, Buffer.from(match[1], 'hex'), KEY_LENGTH, OPTIONS);
		return crypto.timingSafeEqual(key, Buffer.from(match[2], 'hex'));
	}

	match = hash.match(LEGACY_FORMAT);
	if (match) {
		const key = crypto.createHmac('sha1', match[1]).update(password).digest();
		return crypto.timingSafeEqual(key, Buffer.from(match[2], 'hex'));
	}

	return false;
}
