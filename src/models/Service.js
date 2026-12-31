import mongoose from 'mongoose';

export const SERVICE_TYPES = Object.freeze([
  'washing',
  'ironing',
  'wash_and_iron',
  'dry_clean',
]);

export const SERVICE_CATEGORIES = Object.freeze([
  'men',
  'women',
  'kids',
  'household',
]);

const serviceSchema = new mongoose.Schema(
  {
    itemName: {
      type: String,
      required: [true, 'Item name is required'],
      trim: true,
      minlength: [2, 'Item name must be at least 2 characters'],
      maxlength: [80, 'Item name must be at most 80 characters'],
    },
    serviceType: {
      type: String,
      required: [true, 'Service type is required'],
      enum: {
        values: SERVICE_TYPES,
        message: 'Invalid service type',
      },
    },
    category: {
      type: String,
      required: [true, 'Category is required'],
      enum: {
        values: SERVICE_CATEGORIES,
        message: 'Invalid category',
      },
    },
    pricePerPiece: {
      type: Number,
      required: [true, 'Price per piece is required'],
      min: [1, 'Price per piece must be at least Rs. 1'],
      validate: {
        validator: Number.isInteger,
        message: 'Price per piece must be a whole number in PKR',
      },
    },
    imageUrl: {
      type: String,
      trim: true,
      maxlength: [500, 'Image URL is too long'],
      default: '',
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    isDeleted: {
      type: Boolean,
      default: false,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  {
    timestamps: true,
    collection: 'services',
    toJSON: {
      transform(_doc, ret) {
        delete ret.__v;
        return ret;
      },
    },
    toObject: {
      transform(_doc, ret) {
        delete ret.__v;
        return ret;
      },
    },
  }
);

// Case-insensitive unique constraint across non-deleted services
serviceSchema.index(
  { itemName: 1, serviceType: 1, category: 1 },
  {
    unique: true,
    partialFilterExpression: { isDeleted: false },
    collation: { locale: 'en', strength: 2 },
    name: 'uniq_active_service_item_type_category',
  }
);

serviceSchema.index({ isDeleted: 1, isActive: 1, serviceType: 1, category: 1 });

export const Service = mongoose.model('Service', serviceSchema);
