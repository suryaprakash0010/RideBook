import mongoose from 'mongoose';

const pointSchema = new mongoose.Schema(
  {
    lat: { type: Number, required: true },
    lng: { type: Number, required: true },
    speedKmh: { type: Number, default: 0 },
    ts: { type: Number, required: true },
  },
  { _id: false }
);

const tripBreadcrumbSchema = new mongoose.Schema(
  {
    orderId: { type: String, required: true, index: true },
    driverId: { type: String, required: true, index: true },
    batchStart: { type: Date, required: true },
    batchEnd: { type: Date, required: true },
    points: { type: [pointSchema], default: [] },
  },
  { timestamps: true, collection: 'trip_breadcrumbs' }
);

export const TripBreadcrumb = mongoose.model('TripBreadcrumb', tripBreadcrumbSchema);
