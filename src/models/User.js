import mongoose from 'mongoose';
import bcrypt from 'bcrypt';
import { env } from '../config/env.js';
import { PAKISTAN_PHONE_REGEX } from '../utils/phone.js';

export const USER_ROLES = Object.freeze({
  CUSTOMER: 'customer',
  RIDER: 'rider',
  ADMIN: 'admin',
});

export const DHA_PHASES = Object.freeze([1, 2, 3, 4]);

const addressSchema = new mongoose.Schema(
  {
    houseNo: {
      type: String,
      trim: true,
      maxlength: 60,
    },
    street: {
      type: String,
      trim: true,
      maxlength: 120,
    },
    phase: {
      type: Number,
      enum: DHA_PHASES,
    },
    landmark: {
      type: String,
      trim: true,
      maxlength: 120,
      default: '',
    },
  },
  { _id: false }
);

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true,
      minlength: [2, 'Name must be at least 2 characters'],
      maxlength: [80, 'Name must be at most 80 characters'],
    },
    phone: {
      type: String,
      required: [true, 'Phone number is required'],
      unique: true,
      trim: true,
      match: [PAKISTAN_PHONE_REGEX, 'Phone number must be in +923XXXXXXXXX format'],
    },
    password: {
      type: String,
      required: [true, 'Password is required'],
      select: false,
    },
    role: {
      type: String,
      enum: Object.values(USER_ROLES),
      default: USER_ROLES.CUSTOMER,
      required: true,
    },
    address: {
      type: addressSchema,
      default: undefined,
      validate: {
        validator(value) {
          if (this.role !== USER_ROLES.CUSTOMER) {
            return true;
          }
          if (!value) {
            return false;
          }
          const hasHouseNo = typeof value.houseNo === 'string' && value.houseNo.trim().length > 0;
          const hasStreet = typeof value.street === 'string' && value.street.trim().length > 0;
          const hasValidPhase = DHA_PHASES.includes(value.phase);
          return hasHouseNo && hasStreet && hasValidPhase;
        },
        message: 'Customer address must include houseNo, street, and DHA phase (1-4)',
      },
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    tokenVersion: {
      type: Number,
      default: 0,
    },
  },
  {
    timestamps: true,
    toJSON: {
      transform(_doc, ret) {
        delete ret.password;
        delete ret.__v;
        delete ret.tokenVersion;
        return ret;
      },
    },
    toObject: {
      transform(_doc, ret) {
        delete ret.password;
        delete ret.__v;
        delete ret.tokenVersion;
        return ret;
      },
    },
  }
);

userSchema.index({ role: 1, isActive: 1 });

userSchema.pre('save', async function hashPasswordIfModified(next) {
  if (!this.isModified('password')) {
    return next();
  }
  this.password = await bcrypt.hash(this.password, env.bcryptSaltRounds);
  return next();
});

userSchema.methods.comparePassword = async function comparePassword(candidatePassword) {
  return bcrypt.compare(candidatePassword, this.password);
};

export const User = mongoose.model('User', userSchema);
