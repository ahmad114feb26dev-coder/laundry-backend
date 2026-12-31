import { asyncHandler } from '../utils/asyncHandler.js';
import * as riderService from '../services/rider.service.js';

export const getMyTasks = asyncHandler(async (req, res) => {
  const result = await riderService.listRiderTasks(req.user._id, req.validated.query);

  res.status(200).json({
    success: true,
    data: result,
  });
});

export const markPickedUp = asyncHandler(async (req, res) => {
  const order = await riderService.markOrderPickedUp(req.validated.params.id, req.user._id);

  res.status(200).json({
    success: true,
    message: 'Order marked as picked up',
    data: { order },
  });
});

export const startDelivery = asyncHandler(async (req, res) => {
  const order = await riderService.startOrderDelivery(req.validated.params.id, req.user._id);

  res.status(200).json({
    success: true,
    message: 'Delivery started — order is now out for delivery',
    data: { order },
  });
});

export const markDelivered = asyncHandler(async (req, res) => {
  const order = await riderService.markOrderDelivered(
    req.validated.params.id,
    req.user._id,
    req.body
  );

  res.status(200).json({
    success: true,
    message: 'Order delivered and COD payment confirmed',
    data: { order },
  });
});

export const reportFailedAttempt = asyncHandler(async (req, res) => {
  const order = await riderService.recordRiderFailedAttempt(
    req.validated.params.id,
    req.user._id,
    req.body
  );

  res.status(200).json({
    success: true,
    message: 'Failed attempt recorded and visible to admin',
    data: { order },
  });
});
