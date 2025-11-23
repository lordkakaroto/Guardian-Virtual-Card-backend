const mongoose = require('mongoose');

const virtualCardSchema = new mongoose.Schema({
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
  cardDetails: {
    cardNumber: {
      type: String,
      required: true,
      unique: true
    },
    expiryDate: {
      type: String,
      required: true
    },
    cvv: {
      type: String,
      required: true
    },
    cardHolder: {
      type: String,
      required: true
    }
  },
  stripeCardId: String,
  balance: {
    type: Number,
    default: 0,
    min: 0
  },
  limits: {
    daily: { type: Number, default: 100 },
    weekly: { type: Number, default: 500 },
    monthly: { type: Number, default: 2000 },
    perTransaction: { type: Number, default: 50 }
  },
  status: {
    type: String,
    enum: ['active', 'frozen', 'suspended', 'expired'],
    default: 'active'
  },
  spending: {
    daily: { type: Number, default: 0 },
    weekly: { type: Number, default: 0 },
    monthly: { type: Number, default: 0 }
  },
  settings: {
    onlinePurchases: { type: Boolean, default: true },
    international: { type: Boolean, default: false },
    atmWithdrawals: { type: Boolean, default: false }
  },
  isActive: { type: Boolean, default: true }
}, {
  timestamps: true
});

// Reset daily spending at midnight
virtualCardSchema.methods.resetDailySpending = function() {
  this.spending.daily = 0;
  return this.save();
};

// Reset weekly spending on Monday
virtualCardSchema.methods.resetWeeklySpending = function() {
  this.spending.weekly = 0;
  return this.save();
};

// Reset monthly spending on 1st of month
virtualCardSchema.methods.resetMonthlySpending = function() {
  this.spending.monthly = 0;
  return this.save();
};

module.exports = mongoose.model('VirtualCard', virtualCardSchema);