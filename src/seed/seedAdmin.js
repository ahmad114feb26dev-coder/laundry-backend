import { connectDatabase, disconnectDatabase } from '../config/db.js';
import { env } from '../config/env.js';
import { User, USER_ROLES } from '../models/User.js';
import { RefreshToken } from '../models/RefreshToken.js';

async function seedAdmin() {
  const shouldResetPassword = process.argv.includes('--reset-password');

  try {
    await connectDatabase();

    const { name, phone, password } = env.admin;
    const existing = await User.findOne({ phone }).select('+password');

    if (existing) {
      if (existing.role !== USER_ROLES.ADMIN) {
        console.error(
          `Cannot seed admin: phone ${phone} is already registered with role "${existing.role}".`
        );
        process.exitCode = 1;
        return;
      }

      if (shouldResetPassword) {
        existing.name = name;
        existing.password = password;
        existing.isActive = true;
        existing.tokenVersion = (existing.tokenVersion ?? 0) + 1;
        await existing.save();
        await RefreshToken.deleteMany({ userId: existing._id });
        console.log(`Admin credentials refreshed for ${phone} (previous sessions revoked).`);
      } else {
        console.log(`Admin already exists (${existing.phone}). Skipping seed.`);
      }
      return;
    }

    await User.create({
      name,
      phone,
      password,
      role: USER_ROLES.ADMIN,
      isActive: true,
    });

    console.log(`Admin account created successfully: ${name} (${phone})`);
  } catch (error) {
    console.error('Failed to seed admin:', error.message);
    process.exitCode = 1;
  } finally {
    await disconnectDatabase();
  }
}

seedAdmin();
