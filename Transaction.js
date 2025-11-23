const mongoose = require('mongoose');

const transactionSchema = new mongoose.Schema({
  card: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'VirtualCard',
    required: true
  },
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  guardian: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  amount: {
    type: Number,
    required: true,
    min: 0
  },
  currency: {
    type: String,
    default: 'USD'
  },
  merchant: {
    name: String,
    category: String,
    location: String,
    merchantId: String
  },
  type: {
    type: String,
    enum: ['purchase', 'refund', 'top-up', 'withdrawal', 'fee'],
    required: true
  },
  status: {
    type: String,
    enum: ['pending', 'completed', 'failed', 'refunded', 'disputed'],
    default: 'pending'
  },
  description: String,
  location: {
    city: String,
    country: String,
    ipAddress: String
  },
  transactionId: {
    type: String,
    unique: true
  },
  stripeTransactionId: String,
  metadata: mongoose.Schema.Types.Mixed
}, {
  timestamps: true
});

// Generate transaction ID before saving
transactionSchema.pre('save', async function(next) {
  if (!this.transactionId) {
    const timestamp = Date.now().toString(36);
    const random = Math.random().toString(36).substr(2, 5);
    this.transactionId = `TXN_${timestamp}_${random}`.toUpperCase();
  }
  next();
});

module.exports = mongoose.model('Transaction', transactionSchema);