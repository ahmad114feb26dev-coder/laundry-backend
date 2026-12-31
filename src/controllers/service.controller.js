import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { asyncHandler } from '../utils/asyncHandler.js';
import { AppError } from '../utils/AppError.js';
import * as serviceService from '../services/service.service.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const UPLOADS_SERVICES_DIR = process.env.VERCEL
  ? '/tmp/uploads/services'
  : path.resolve(__dirname, '../../uploads/services');
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;

const ALLOWED_IMAGE_MIME = Object.freeze({
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
});

function hasValidMagicBytes(buffer, ext) {
  if (!buffer || buffer.length < 12) return false;
  if (ext === 'jpg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (ext === 'png') {
    return (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (ext === 'webp') {
    return (
      buffer.toString('ascii', 0, 4) === 'RIFF' &&
      buffer.toString('ascii', 8, 12) === 'WEBP'
    );
  }
  return false;
}

export const uploadServiceImage = asyncHandler(async (req, res) => {
  const { imageData } = req.body;
  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/.exec(
    imageData
  );
  if (!match) {
    throw new AppError(
      'Only JPG, PNG, and WebP images are supported',
      400,
      'INVALID_IMAGE_FORMAT'
    );
  }

  const ext = ALLOWED_IMAGE_MIME[match[1].toLowerCase()];
  const buffer = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');

  if (buffer.length === 0 || buffer.length > MAX_IMAGE_BYTES) {
    throw new AppError('Image size must be under 3 MB', 400, 'IMAGE_TOO_LARGE');
  }

  if (!hasValidMagicBytes(buffer, ext)) {
    throw new AppError('Uploaded file is not a valid image', 400, 'INVALID_IMAGE_CONTENT');
  }

  await fs.mkdir(UPLOADS_SERVICES_DIR, { recursive: true });
  const filename = `srv-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
  const targetPath = path.join(UPLOADS_SERVICES_DIR, filename);
  await fs.writeFile(targetPath, buffer);

  res.status(201).json({
    success: true,
    message: 'Image uploaded successfully',
    data: {
      imageUrl: `/api/uploads/services/${filename}`,
    },
  });
});

export const getPublicServices = asyncHandler(async (req, res) => {
  const result = await serviceService.listPublicServices(req.validated.query);

  res.status(200).json({
    success: true,
    data: result,
  });
});

export const getAdminServices = asyncHandler(async (req, res) => {
  const result = await serviceService.listAdminServices(req.validated.query);

  res.status(200).json({
    success: true,
    data: result,
  });
});

export const createService = asyncHandler(async (req, res) => {
  const service = await serviceService.createService(req.body, req.user._id);

  res.status(201).json({
    success: true,
    message: 'Service created successfully',
    data: { service },
  });
});

export const updateService = asyncHandler(async (req, res) => {
  const { id } = req.validated.params;
  const service = await serviceService.updateService(id, req.body, req.user._id);

  res.status(200).json({
    success: true,
    message: 'Service updated successfully',
    data: { service },
  });
});

export const updateServiceStatus = asyncHandler(async (req, res) => {
  const { id } = req.validated.params;
  const { isActive } = req.body;
  const service = await serviceService.updateServiceStatus(id, isActive, req.user._id);

  res.status(200).json({
    success: true,
    message: isActive ? 'Service is now visible on Rate List' : 'Service hidden from Rate List',
    data: { service },
  });
});

export const deleteService = asyncHandler(async (req, res) => {
  const { id } = req.validated.params;
  await serviceService.softDeleteService(id, req.user._id);

  res.status(200).json({
    success: true,
    message: 'Service deleted successfully',
  });
});
