const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema({
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true
  },
  password: {
    type: String,
    required: true,
    minlength: 6
  },
  role: {
    type: String,
    enum: ['guardian', 'youth', 'admin'],
    required: true
  },
  profile: {
    firstName: String,
    lastName: String,
    dateOfBirth: Date,
    phone: String,
    avatar: String
  },
  // Guardian-specific fields
  guardianInfo: {
    mobileMoneyNumber: String,
    mobileMoneyProvider: String,
    governmentId: String,
    idVerified: { type: Boolean, default: false },
    address: {
      street: String,
      city: String,
      state: String,
      country: String,
      zipCode: String
    }
  },
  // Youth-specific fields
  youthInfo: {
    guardian: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User'
    },
    allowance: {
      amount: Number,
      frequency: {
        type: String,
        enum: ['weekly', 'bi-weekly', 'monthly']
      },
      nextPayment: Date
    },
    spendingLimit: {
      daily: Number,
      weekly: Number,
      monthly: Number
    },
    restrictions: {
      blockedCategories: [String],
      blockedMerchants: [String],
      maxTransactionAmount: Number
    }
  },
  // Linked accounts
  linkedYouths: [{
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  }],
  notifications: {
    email: { type: Boolean, default: true },
    sms: { type: Boolean, default: true },
    push: { type: Boolean, default: true }
  },
  isActive: { type: Boolean, default: true },
  lastLogin: Date
}, {
  timestamps: true
});

// Hash password before saving
userSchema.pre('save', async function(next) {
  if (!this.isModified('password')) return next();
  this.password = await bcrypt.hash(this.password, 12);
  next();
});

// Compare password method
userSchema.methods.comparePassword = async function(candidatePassword) {
  return await bcrypt.compare(candidatePassword, this.password);
};

// Hide password in JSON responses
userSchema.methods.toJSON = function() {
  const user = this.toObject();
  delete user.password;
  return user;
};

module.exports = mongoose.model('User', userSchema);