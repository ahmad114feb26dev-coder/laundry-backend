import { asyncHandler } from '../utils/asyncHandler.js';
import * as orderService from '../services/order.service.js';

export const getTimeSlots = asyncHandler(async (req, res) => {
  const result = await orderService.getAvailableTimeSlots(req.validated.query.date);

  res.status(200).json({
    success: true,
    data: result,
  });
});

export const createOrder = asyncHandler(async (req, res) => {
  const headerKey = req.headers['idempotency-key'];
  const { order, isReplay } = await orderService.createCustomerOrder(
    req.user._id,
    req.body,
    headerKey
  );

  res.status(isReplay ? 200 : 201).json({
    success: true,
    message: isReplay ? 'Order already placed' : 'Order placed successfully',
    data: { order, isReplay },
  });
});

export const getMyOrders = asyncHandler(async (req, res) => {
  const result = await orderService.listCustomerOrders(req.user._id, req.validated.query);

  res.status(200).json({
    success: true,
    data: result,
  });
});

export const getOrderById = asyncHandler(async (req, res) => {
  const order = await orderService.getCustomerOrderById(req.validated.params.id, req.user._id);

  res.status(200).json({
    success: true,
    data: { order },
  });
});

export const cancelOrder = asyncHandler(async (req, res) => {
  const order = await orderService.cancelCustomerOrder(req.validated.params.id, req.user._id);

  res.status(200).json({
    success: true,
    message: 'Order cancelled and pickup slot released',
    data: { order },
  });
});
