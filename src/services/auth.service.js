import { User, USER_ROLES } from '../models/User.js';
import { RefreshToken } from '../models/RefreshToken.js';
import { AppError } from '../utils/AppError.js';
import {
  hashToken,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../utils/token.js';

async function issueSession(user) {
  const accessToken = signAccessToken(user);
  const { token: refreshToken, expiresAt } = signRefreshToken(user);

  await RefreshToken.create({
    userId: user._id,
    tokenHash: hashToken(refreshToken),
    expiresAt,
  });

  return {
    user: user.toJSON(),
    accessToken,
    refreshToken,
  };
}

export async function registerCustomer({ name, phone, password, address }) {
  const existingUser = await User.exists({ phone });
  if (existingUser) {
    throw new AppError('An account with this phone number already exists', 409, 'DUPLICATE_PHONE');
  }

  // Public registration strictly assigns the customer role regardless of request payload.
  const user = await User.create({
    name,
    phone,
    password,
    role: USER_ROLES.CUSTOMER,
    address,
    isActive: true,
  });

  return issueSession(user);
}

export async function loginUser({ phone, password }) {
  const user = await User.findOne({ phone }).select('+password');
  if (!user) {
    throw new AppError('Invalid phone number or password', 401, 'INVALID_CREDENTIALS');
  }

  const isPasswordMatch = await user.comparePassword(password);
  if (!isPasswordMatch) {
    throw new AppError('Invalid phone number or password', 401, 'INVALID_CREDENTIALS');
  }

  if (!user.isActive) {
    throw new AppError(
      'Your account has been deactivated. Please contact admin.',
      403,
      'ACCOUNT_DEACTIVATED'
    );
  }

  return issueSession(user);
}

export async function refreshUserSession(rawRefreshToken) {
  if (!rawRefreshToken) {
    throw new AppError('Refresh token is missing', 401, 'MISSING_REFRESH_TOKEN');
  }

  let payload;
  try {
    payload = verifyRefreshToken(rawRefreshToken);
  } catch {
    throw new AppError('Invalid or expired refresh token', 401, 'INVALID_REFRESH_TOKEN');
  }

  const tokenHash = hashToken(rawRefreshToken);
  const storedToken = await RefreshToken.findOneAndDelete({ tokenHash });

  if (!storedToken) {
    // Token was already rotated or logged out; revoke remaining sessions for safety.
    if (payload?.sub) {
      await RefreshToken.deleteMany({ userId: payload.sub });
    }
    throw new AppError('Refresh token is invalid or has already been used', 401, 'REFRESH_TOKEN_REVOKED');
  }

  if (storedToken.expiresAt.getTime() <= Date.now()) {
    throw new AppError('Refresh token has expired', 401, 'REFRESH_TOKEN_EXPIRED');
  }

  const user = await User.findById(storedToken.userId);
  if (!user) {
    throw new AppError('User account no longer exists', 401, 'UNAUTHORIZED');
  }

  if (!user.isActive) {
    await RefreshToken.deleteMany({ userId: user._id });
    throw new AppError(
      'Your account has been deactivated. Please contact admin.',
      403,
      'ACCOUNT_DEACTIVATED'
    );
  }

  if ((user.tokenVersion ?? 0) !== (payload.tv ?? 0)) {
    await RefreshToken.deleteMany({ userId: user._id });
    throw new AppError('Session has been revoked. Please log in again.', 401, 'SESSION_REVOKED');
  }

  return issueSession(user);
}

export async function logoutUser(rawRefreshToken) {
  if (!rawRefreshToken) {
    return;
  }

  const tokenHash = hashToken(rawRefreshToken);
  await RefreshToken.deleteOne({ tokenHash });
}

export async function getProfile(userId) {
  const user = await User.findById(userId);
  if (!user) {
    throw new AppError('User not found', 404, 'USER_NOT_FOUND');
  }
  return user.toJSON();
}

export async function updateProfile(userId, { name, address }) {
  const user = await User.findById(userId);
  if (!user) {
    throw new AppError('User not found', 404, 'USER_NOT_FOUND');
  }

  if (name !== undefined) {
    user.name = name;
  }

  if (address !== undefined && user.role === USER_ROLES.CUSTOMER) {
    user.address = {
      houseNo: address.houseNo,
      street: address.street,
      phase: address.phase,
      landmark: address.landmark ?? '',
    };
  }

  await user.save();
  return user.toJSON();
}

export async function changePassword(userId, { currentPassword, newPassword }) {
  const user = await User.findById(userId).select('+password');
  if (!user) {
    throw new AppError('User not found', 404, 'USER_NOT_FOUND');
  }

  const isCurrentValid = await user.comparePassword(currentPassword);
  if (!isCurrentValid) {
    throw new AppError('Current password is incorrect', 400, 'INVALID_CURRENT_PASSWORD');
  }

  user.password = newPassword;
  user.tokenVersion = (user.tokenVersion ?? 0) + 1;
  await user.save();

  // Revoke all old refresh tokens across all sessions/devices
  await RefreshToken.deleteMany({ userId: user._id });

  // Issue a fresh session for the current user while every previous token stays invalid
  return issueSession(user);
}
