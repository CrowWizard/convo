import { z } from "zod";
import type { Tool } from "./tool.js";

const orderToolInputSchema = z.object({
  orderId: z.string().min(1)
});

const createTicketInputSchema = z.object({
  orderId: z.string().min(1),
  email: z.string().email()
});

const createReturnRequestInputSchema = z.object({
  orderId: z.string().min(1),
  email: z.string().email().optional(),
  contact: z.string().min(1).optional(),
  reason: z.string().min(1).optional(),
  customer_last_name: z.string().min(1).optional()
}).passthrough();

const createSupportTicketInputSchema = z.object({
  model: z.string().min(1),
  issue: z.string().min(1),
  contact: z.string().min(1),
  customer_last_name: z.string().min(1).optional()
}).passthrough();

const createBulkOrderRequestInputSchema = z.object({
  category: z.string().min(1),
  quantity: z.string().min(1).optional(),
  custom_requirement: z.string().min(1).optional(),
  contact_info: z.string().min(1),
  customer_last_name: z.string().min(1).optional()
}).passthrough();

export function createBuiltInTools(): Tool<unknown>[] {
  return [
    {
      name: "queryShipping",
      description: "查询订单物流状态。",
      schema: orderToolInputSchema,
      execute: async (input) => {
        const order = orderToolInputSchema.parse(input);
        return { orderId: order.orderId, status: "in_transit", eta: "2 days" };
      }
    },
    {
      name: "createTicket",
      description: "创建客服工单。",
      schema: createTicketInputSchema,
      execute: async (input) => {
        const ticket = createTicketInputSchema.parse(input);
        return { ticketId: `TICKET-${ticket.orderId}`, email: ticket.email };
      }
    },
    {
      name: "createReturnRequest",
      description: "创建退货申请。",
      schema: createReturnRequestInputSchema,
      execute: async (input) => {
        const request = createReturnRequestInputSchema.parse(input);
        return { returnRequestId: `RET-${request.orderId}`, contact: request.contact ?? request.email, status: "created" };
      }
    },
    {
      name: "createSupportTicket",
      description: "创建技术支持工单。",
      schema: createSupportTicketInputSchema,
      execute: async (input) => {
        const request = createSupportTicketInputSchema.parse(input);
        return { supportTicketId: `SUP-${Date.now()}`, model: request.model, contact: request.contact, status: "created" };
      }
    },
    {
      name: "createBulkOrderRequest",
      description: "创建批量采购需求。",
      schema: createBulkOrderRequestInputSchema,
      execute: async (input) => {
        const request = createBulkOrderRequestInputSchema.parse(input);
        return { bulkRequestId: `BULK-${Date.now()}`, category: request.category, contact: request.contact_info, status: "created" };
      }
    }
  ];
}
