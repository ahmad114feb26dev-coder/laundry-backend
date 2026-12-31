import { asyncHandler } from '../utils/asyncHandler.js';
import * as adminService from '../services/admin.service.js';

export const getUsers = asyncHandler(async (req, res) => {
  const result = await adminService.listUsers(req.validated.query);

  res.status(200).json({
    success: true,
    data: result,
  });
});

export const createRider = asyncHandler(async (req, res) => {
  const rider = await adminService.createRider(req.body);

  res.status(201).json({
    success: true,
    message: 'Rider account created successfully',
    data: { user: rider },
  });
});

export const updateUserStatus = asyncHandler(async (req, res) => {
  const { id } = req.validated.params;
  const { isActive } = req.body;

  const user = await adminService.updateUserStatus(id, isActive, req.user._id);

  res.status(200).json({
    success: true,
    message: isActive ? 'User account activated' : 'User account deactivated and sessions revoked',
    data: { user },
  });
});

export const resetUserPassword = asyncHandler(async (req, res) => {
  const { id } = req.validated.params;
  const { newPassword } = req.body;

  const user = await adminService.resetUserPassword(id, newPassword);

  res.status(200).json({
    success: true,
    message: 'User password reset successfully and old sessions revoked',
    data: { user },
  });
});
