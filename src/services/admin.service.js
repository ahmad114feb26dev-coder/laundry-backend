import { User, USER_ROLES } from '../models/User.js';
import { RefreshToken } from '../models/RefreshToken.js';
import { AppError } from '../utils/AppError.js';

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export async function listUsers({ search = '', role = 'all', status = 'all', page = 1, limit = 10 }) {
  const filter = {};

  if (role && role !== 'all') {
    filter.role = role;
  }

  if (status === 'active') {
    filter.isActive = true;
  } else if (status === 'inactive') {
    filter.isActive = false;
  }

  if (search) {
    const regex = new RegExp(escapeRegex(search), 'i');
    filter.$or = [{ name: regex }, { phone: regex }];
  }

  const skip = (page - 1) * limit;

  const [users, total, totalUsers, customersCount, ridersCount, adminsCount, activeCount] =
    await Promise.all([
      User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      User.countDocuments(filter),
      User.countDocuments({}),
      User.countDocuments({ role: USER_ROLES.CUSTOMER }),
      User.countDocuments({ role: USER_ROLES.RIDER }),
      User.countDocuments({ role: USER_ROLES.ADMIN }),
      User.countDocuments({ isActive: true }),
    ]);

  return {
    users: users.map((u) => u.toJSON()),
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
    stats: {
      totalUsers,
      customersCount,
      ridersCount,
      adminsCount,
      activeCount,
      inactiveCount: totalUsers - activeCount,
    },
  };
}

export async function createRider({ name, phone, password }) {
  const existingUser = await User.exists({ phone });
  if (existingUser) {
    throw new AppError('An account with this phone number already exists', 409, 'DUPLICATE_PHONE');
  }

  const rider = await User.create({
    name,
    phone,
    password,
    role: USER_ROLES.RIDER,
    isActive: true,
  });

  return rider.toJSON();
}

export async function updateUserStatus(targetUserId, isActive, actingAdminId) {
  if (targetUserId === actingAdminId.toString() && !isActive) {
    throw new AppError('You cannot deactivate your own admin account', 400, 'SELF_DEACTIVATION_FORBIDDEN');
  }

  const user = await User.findById(targetUserId);
  if (!user) {
    throw new AppError('User not found', 404, 'USER_NOT_FOUND');
  }

  user.isActive = isActive;

  if (!isActive) {
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    await RefreshToken.deleteMany({ userId: user._id });
  }

  await user.save();
  return user.toJSON();
}

export async function resetUserPassword(targetUserId, newPassword) {
  const user = await User.findById(targetUserId).select('+password');
  if (!user) {
    throw new AppError('User not found', 404, 'USER_NOT_FOUND');
  }

  user.password = newPassword;
  user.tokenVersion = (user.tokenVersion ?? 0) + 1;
  await user.save();

  // Revoke all active refresh tokens for this user
  await RefreshToken.deleteMany({ userId: user._id });

  return user.toJSON();
}
