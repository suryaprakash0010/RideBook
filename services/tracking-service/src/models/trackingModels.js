import mongoose from 'mongoose';

const timelineEventSchema = new mongoose.Schema(
  {
    status: { type: String, required: true },
    stateVersion: { type: Number, required: true },
    timestamp: { type: Date, required: true },
    actorId: { type: String, default: null },
    note: { type: String, default: '' },
  },
  { _id: false }
);

const orderTimelineSchema = new mongoose.Schema(
  {
    orderId: { type: String, required: true, unique: true, index: true },
    orderType: { type: String, default: 'RIDE' },
    riderId: { type: String, default: null },
    driverId: { type: String, default: null },
    currentStatus: { type: String, required: true },
    stateVersion: { type: Number, required: true, default: 1 },
    fareAmount: { type: Number, default: 0 },
    surgeMultiplier: { type: Number, default: 1 },
    awbNumber: { type: String, default: null },
    pickup: {
      lat: Number,
      lng: Number,
      address: String,
    },
    dropoff: {
      lat: Number,
      lng: Number,
      address: String,
    },
    events: { type: [timelineEventSchema], default: [] },
  },
  { timestamps: true, collection: 'order_timelines' }
);

const parcelScanSchema = new mongoose.Schema(
  {
    status: { type: String, required: true },
    hubCode: { type: String, required: true },
    hubName: { type: String, required: true },
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
    operatorId: { type: String, default: 'hub-scanner-01' },
    remarks: { type: String, default: '' },
    scannedAt: { type: Date, required: true },
  },
  { _id: false }
);

const parcelLedgerSchema = new mongoose.Schema(
  {
    awb: { type: String, required: true, unique: true, index: true },
    orderId: { type: String, default: null },
    senderName: { type: String, required: true },
    recipientName: { type: String, required: true },
    weightKg: { type: Number, default: 1.5 },
    originHub: { type: String, required: true },
    destinationHub: { type: String, required: true },
    currentStatus: { type: String, required: true, default: 'BOOKED' },
    stateVersion: { type: Number, required: true, default: 1 },
    scans: { type: [parcelScanSchema], default: [] },
  },
  { timestamps: true, collection: 'parcel_ledgers' }
);

const tripBreadcrumbReadSchema = new mongoose.Schema(
  {
    orderId: { type: String, index: true },
    driverId: String,
    batchStart: Date,
    batchEnd: Date,
    points: [
      {
        lat: Number,
        lng: Number,
        speedKmh: Number,
        ts: Number,
      },
    ],
  },
  { collection: 'trip_breadcrumbs' }
);

export const OrderTimeline = mongoose.model('OrderTimeline', orderTimelineSchema);
export const ParcelLedger = mongoose.model('ParcelLedger', parcelLedgerSchema);
export const TripBreadcrumbRead = mongoose.model('TripBreadcrumbRead', tripBreadcrumbReadSchema);
