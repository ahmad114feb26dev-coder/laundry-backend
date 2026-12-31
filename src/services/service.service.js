import { Service } from '../models/Service.js';
import { AppError } from '../utils/AppError.js';

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

async function ensureUniqueService({ itemName, serviceType, category, excludeId = null }) {
  const query = {
    itemName,
    serviceType,
    category,
    isDeleted: false,
  };

  if (excludeId) {
    query._id = { $ne: excludeId };
  }

  const duplicate = await Service.findOne(query)
    .collation({ locale: 'en', strength: 2 })
    .select('_id')
    .lean();

  if (duplicate) {
    throw new AppError(
      'A service with this item name, service type, and category already exists',
      409,
      'DUPLICATE_SERVICE'
    );
  }
}

export async function listPublicServices({ search = '', serviceType = 'all', category = 'all' }) {
  const filter = {
    isDeleted: false,
    isActive: true,
  };

  if (serviceType && serviceType !== 'all') {
    filter.serviceType = serviceType;
  }

  if (category && category !== 'all') {
    filter.category = category;
  }

  if (search) {
    filter.itemName = new RegExp(escapeRegex(search), 'i');
  }

  const services = await Service.find(filter)
    .select('itemName serviceType category pricePerPiece imageUrl isActive updatedAt')
    .sort({ category: 1, itemName: 1, serviceType: 1 });

  return {
    services: services.map((s) => s.toJSON()),
    total: services.length,
  };
}

export async function listAdminServices({
  search = '',
  serviceType = 'all',
  category = 'all',
  status = 'all',
  page = 1,
  limit = 10,
}) {
  const filter = {
    isDeleted: false,
  };

  if (serviceType && serviceType !== 'all') {
    filter.serviceType = serviceType;
  }

  if (category && category !== 'all') {
    filter.category = category;
  }

  if (status === 'active') {
    filter.isActive = true;
  } else if (status === 'inactive') {
    filter.isActive = false;
  }

  if (search) {
    filter.itemName = new RegExp(escapeRegex(search), 'i');
  }

  const skip = (page - 1) * limit;

  const [services, total, totalServices, activeCount] = await Promise.all([
    Service.find(filter)
      .populate('createdBy', 'name phone')
      .populate('updatedBy', 'name phone')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit),
    Service.countDocuments(filter),
    Service.countDocuments({ isDeleted: false }),
    Service.countDocuments({ isDeleted: false, isActive: true }),
  ]);

  return {
    services: services.map((s) => s.toJSON()),
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
    stats: {
      totalServices,
      activeCount,
      inactiveCount: totalServices - activeCount,
    },
  };
}

export async function createService(payload, adminId) {
  const {
    itemName,
    serviceType,
    category,
    pricePerPiece,
    imageUrl = '',
    isActive = true,
  } = payload;

  await ensureUniqueService({ itemName, serviceType, category });

  const service = await Service.create({
    itemName,
    serviceType,
    category,
    pricePerPiece,
    imageUrl,
    isActive,
    isDeleted: false,
    createdBy: adminId,
    updatedBy: adminId,
  });

  return service.toJSON();
}

export async function updateService(serviceId, payload, adminId) {
  const service = await Service.findOne({ _id: serviceId, isDeleted: false });
  if (!service) {
    throw new AppError('Service not found', 404, 'SERVICE_NOT_FOUND');
  }

  const { itemName, serviceType, category, pricePerPiece, imageUrl, isActive } = payload;

  await ensureUniqueService({
    itemName,
    serviceType,
    category,
    excludeId: service._id,
  });

  service.itemName = itemName;
  service.serviceType = serviceType;
  service.category = category;
  service.pricePerPiece = pricePerPiece;
  if (typeof imageUrl === 'string') {
    service.imageUrl = imageUrl;
  }
  if (typeof isActive === 'boolean') {
    service.isActive = isActive;
  }
  service.updatedBy = adminId;

  await service.save();
  return service.toJSON();
}

export async function updateServiceStatus(serviceId, isActive, adminId) {
  const service = await Service.findOne({ _id: serviceId, isDeleted: false });
  if (!service) {
    throw new AppError('Service not found', 404, 'SERVICE_NOT_FOUND');
  }

  service.isActive = isActive;
  service.updatedBy = adminId;
  await service.save();

  return service.toJSON();
}

export async function softDeleteService(serviceId, adminId) {
  const service = await Service.findOne({ _id: serviceId, isDeleted: false });
  if (!service) {
    throw new AppError('Service not found', 404, 'SERVICE_NOT_FOUND');
  }

  service.isDeleted = true;
  service.isActive = false;
  service.updatedBy = adminId;
  await service.save();

  return service.toJSON();
}
