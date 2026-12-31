import { asyncHandler } from '../utils/asyncHandler.js';
import * as adminOrderService from '../services/adminOrder.service.js';

export const getOrderStats = asyncHandler(async (_req, res) => {
  const stats = await adminOrderService.getAdminOrderStats();

  res.status(200).json({
    success: true,
    data: stats,
  });
});

export const getOrders = asyncHandler(async (req, res) => {
  const result = await adminOrderService.listAdminOrders(req.validated.query);

  res.status(200).json({
    success: true,
    data: result,
  });
});

export const getOrderById = asyncHandler(async (req, res) => {
  const result = await adminOrderService.getAdminOrderById(req.validated.params.id);

  res.status(200).json({
    success: true,
    data: result,
  });
});

export const updateOrderStatus = asyncHandler(async (req, res) => {
  const result = await adminOrderService.updateAdminOrderStatus(
    req.validated.params.id,
    req.body,
    req.user._id
  );

  res.status(200).json({
    success: true,
    message: `Order status updated to ${result.order.status.replace(/_/g, ' ')}`,
    data: result,
  });
});

export const editOrderBill = asyncHandler(async (req, res) => {
  const result = await adminOrderService.editAdminOrderBill(
    req.validated.params.id,
    req.body,
    req.user._id
  );

  res.status(200).json({
    success: true,
    message: 'Order bill updated and edit history recorded',
    data: result,
  });
});

export const updateOrderPayment = asyncHandler(async (req, res) => {
  const result = await adminOrderService.updateAdminOrderPayment(
    req.validated.params.id,
    req.body
  );

  res.status(200).json({
    success: true,
    message: `Payment marked as ${result.order.paymentStatus}`,
    data: result,
  });
});

export const assignRider = asyncHandler(async (req, res) => {
  const result = await adminOrderService.assignRiderToOrder(req.validated.params.id, req.body);

  res.status(200).json({
    success: true,
    message: req.body.riderId
      ? `${req.body.leg === 'pickup' ? 'Pickup' : 'Delivery'} rider assigned successfully`
      : `${req.body.leg === 'pickup' ? 'Pickup' : 'Delivery'} rider unassigned`,
    data: result,
  });
});

export const getRiderCashSummary = asyncHandler(async (req, res) => {
  const summary = await adminOrderService.getRiderCashSummary(req.validated.query);

  res.status(200).json({
    success: true,
    data: summary,
  });
});
