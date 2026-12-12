import { ConflictError } from './errors.js';

export const ORDER_STATES = Object.freeze({
  PLACED: 'PLACED',
  PAYMENT_PENDING: 'PAYMENT_PENDING',
  ACCEPTED: 'ACCEPTED',
  PREPARING_OR_ENROUTE: 'PREPARING_OR_ENROUTE',
  PICKED_UP: 'PICKED_UP',
  DELIVERED: 'DELIVERED',
  CANCELLED: 'CANCELLED',
  REFUNDED: 'REFUNDED',
});

export const ORDER_TRANSITIONS = Object.freeze({
  [ORDER_STATES.PLACED]: [ORDER_STATES.PAYMENT_PENDING, ORDER_STATES.ACCEPTED, ORDER_STATES.CANCELLED],
  [ORDER_STATES.PAYMENT_PENDING]: [ORDER_STATES.ACCEPTED, ORDER_STATES.CANCELLED],
  [ORDER_STATES.ACCEPTED]: [ORDER_STATES.PREPARING_OR_ENROUTE, ORDER_STATES.CANCELLED],
  [ORDER_STATES.PREPARING_OR_ENROUTE]: [ORDER_STATES.PICKED_UP, ORDER_STATES.CANCELLED],
  [ORDER_STATES.PICKED_UP]: [ORDER_STATES.DELIVERED, ORDER_STATES.CANCELLED],
  [ORDER_STATES.DELIVERED]: [],
  [ORDER_STATES.CANCELLED]: [ORDER_STATES.REFUNDED],
  [ORDER_STATES.REFUNDED]: [],
});

export function canTransitionOrder(fromState, toState) {
  const allowed = ORDER_TRANSITIONS[fromState];
  if (!allowed) return false;
  return allowed.includes(toState);
}

export function assertOrderTransition(fromState, toState) {
  if (!canTransitionOrder(fromState, toState)) {
    throw new ConflictError(
      `Illegal order FSM transition from ${fromState} to ${toState}`,
      { fromState, toState, allowedNext: ORDER_TRANSITIONS[fromState] || [] }
    );
  }
}

export const PARCEL_STATES = Object.freeze({
  BOOKED: 'BOOKED',
  PICKED_UP: 'PICKED_UP',
  ORIGIN_HUB: 'ORIGIN_HUB',
  IN_TRANSIT: 'IN_TRANSIT',
  DEST_HUB: 'DEST_HUB',
  OUT_FOR_DELIVERY: 'OUT_FOR_DELIVERY',
  DELIVERED: 'DELIVERED',
  CANCELLED: 'CANCELLED',
});

export const PARCEL_TRANSITIONS = Object.freeze({
  [PARCEL_STATES.BOOKED]: [PARCEL_STATES.PICKED_UP, PARCEL_STATES.CANCELLED],
  [PARCEL_STATES.PICKED_UP]: [PARCEL_STATES.ORIGIN_HUB],
  [PARCEL_STATES.ORIGIN_HUB]: [PARCEL_STATES.IN_TRANSIT],
  [PARCEL_STATES.IN_TRANSIT]: [PARCEL_STATES.DEST_HUB],
  [PARCEL_STATES.DEST_HUB]: [PARCEL_STATES.OUT_FOR_DELIVERY],
  [PARCEL_STATES.OUT_FOR_DELIVERY]: [PARCEL_STATES.DELIVERED, PARCEL_STATES.DEST_HUB],
  [PARCEL_STATES.DELIVERED]: [],
  [PARCEL_STATES.CANCELLED]: [],
});

export function assertParcelTransition(fromState, toState) {
  const allowed = PARCEL_TRANSITIONS[fromState];
  if (!allowed || !allowed.includes(toState)) {
    throw new ConflictError(
      `Illegal parcel FSM transition from ${fromState} to ${toState}`,
      { fromState, toState, allowedNext: allowed || [] }
    );
  }
}
