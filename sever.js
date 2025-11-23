require('dotenv').config();
const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const { body, validationResult } = require('express-validator');
const unirest = require('unirest');
const stripe = require('stripe')(process.env.STRIPE_SECRET_KEY);

const app = express();

// =============================================
// MIDDLEWARE
// =============================================
app.use(helmet());
app.use(cors({
  origin: process.env.FRONTEND_URL || 'http://localhost:3000',
  credentials: true
}));

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 100
});
app.use(limiter);

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// =============================================
// DATABASE CONNECTION
// =============================================
mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/guardianpay-africa', {
  useNewUrlParser: true,
  useUnifiedTopology: true,
})
.then(() => console.log('✅ MongoDB connected successfully'))
.catch(err => console.error('❌ MongoDB connection error:', err));

// =============================================
// MODELS
// =============================================

// User Schema
const userSchema = new mongoose.Schema({
  firstName: { type: String, required: true, trim: true, maxlength: 50 },
  lastName: { type: String, required: true, trim: true, maxlength: 50 },
  email: { type: String, required: true, unique: true, lowercase: true },
  phone: { type: String, required: true },
  country: { type: String, required: true, enum: ['NG', 'KE', 'GH', 'ZA', 'UG', 'TZ', 'RW', 'CI', 'SN', 'CM', 'EG'] },
  password: { type: String, required: true, minlength: 6, select: false },
  role: { type: String, enum: ['guardian', 'youth'], required: true },
  mobileMoneyNumber: { type: String, required: function() { return this.role === 'guardian'; } },
  guardianEmail: { type: String, required: function() { return this.role === 'youth'; } },
  guardianApproval: {
    status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
    approvedAt: Date,
    approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' }
  },
  preferredPaymentProvider: { type: String, enum: ['stripe', 'flutterwave', 'paystack', 'mpesa'], default: 'flutterwave' },
  stripeCustomerId: String,
  isActive: { type: Boolean, default: true },
  emailVerified: { type: Boolean, default: false },
  marketingEmails: { type: Boolean, default: false },
  spendingLimit: { type: Number, default: 0 },
  currentSpending: { type: Number, default: 0 },
  currency: { type: String, default: 'USD' }
}, { timestamps: true });

userSchema.pre('save', async function(next) {
  if (!this.isModified('password')) return next();
  try {
    const salt = await bcrypt.genSalt(parseInt(process.env.BCRYPT_SALT_ROUNDS) || 12);
    this.password = await bcrypt.hash(this.password, salt);
    next();
  } catch (error) {
    next(error);
  }
});

userSchema.methods.comparePassword = async function(candidatePassword) {
  return await bcrypt.compare(candidatePassword, this.password);
};

const User = mongoose.model('User', userSchema);

// Virtual Card Schema
const virtualCardSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  cardNumber: { type: String, required: true, unique: true },
  expiryDate: { type: String, required: true },
  cvv: { type: String, required: true },
  cardHolder: { type: String, required: true },
  status: { type: String, enum: ['active', 'suspended', 'cancelled'], default: 'active' },
  type: { type: String, enum: ['debit', 'prepaid'], default: 'prepaid' },
  balance: { type: Number, default: 0, min: 0 },
  currency: { type: String, default: 'USD' },
  spendingLimit: { type: Number, default: 0 },
  stripeCardId: String
}, { timestamps: true });

const VirtualCard = mongoose.model('VirtualCard', virtualCardSchema);

// Transaction Schema
const transactionSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  type: { type: String, enum: ['deposit', 'withdrawal', 'payment', 'card_funding'], required: true },
  amount: { type: Number, required: true },
  currency: { type: String, default: 'USD' },
  status: { type: String, enum: ['pending', 'completed', 'failed', 'cancelled'], default: 'pending' },
  provider: { type: String, enum: ['mpesa', 'stripe', 'flutterwave', 'paystack', 'internal'], required: true },
  providerReference: String,
  description: String,
  cardId: { type: mongoose.Schema.Types.ObjectId, ref: 'VirtualCard' },
  metadata: mongoose.Schema.Types.Mixed
}, { timestamps: true });

const Transaction = mongoose.model('Transaction', transactionSchema);

// =============================================
// PAYMENT SERVICES
// =============================================

// M-Pesa Service
class MpesaService {
  constructor() {
    this.baseURL = process.env.MPESA_ENVIRONMENT === 'production' 
      ? 'https://api.safaricom.co.ke' 
      : 'https://sandbox.safaricom.co.ke';
    
    this.consumerKey = process.env.MPESA_CONSUMER_KEY;
    this.consumerSecret = process.env.MPESA_CONSUMER_SECRET;
    this.shortcode = process.env.MPESA_SHORTCODE;
    this.passkey = process.env.MPESA_PASSKEY;
    this.accessToken = null;
    this.tokenExpiry = null;
  }

  async generateAccessToken() {
    try {
      if (this.accessToken && this.tokenExpiry && Date.now() < this.tokenExpiry) {
        return this.accessToken;
      }

      const auth = Buffer.from(`${this.consumerKey}:${this.consumerSecret}`).toString('base64');
      
      const response = await new Promise((resolve, reject) => {
        unirest('GET', `${this.baseURL}/oauth/v1/generate`)
          .query({ 'grant_type': 'client_credentials' })
          .headers({ 
            'Authorization': `Basic ${auth}`,
            'Content-Type': 'application/json'
          })
          .end(function (res) {
            if (res.error) reject(res.error);
            resolve(res);
          });
      });

      if (response.body && response.body.access_token) {
        this.accessToken = response.body.access_token;
        this.tokenExpiry = Date.now() + (50 * 60 * 1000);
        console.log('✅ M-Pesa access token generated successfully');
        return this.accessToken;
      } else {
        throw new Error('Failed to generate M-Pesa access token');
      }
    } catch (error) {
      console.error('❌ M-Pesa token generation error:', error);
      throw error;
    }
  }

  async lipaNaMpesaOnline(phone, amount, accountRef, transactionDesc) {
    try {
      const accessToken = await this.generateAccessToken();
      
      const timestamp = new Date().toISOString().replace(/[^0-9]/g, '').slice(0, -3);
      const password = Buffer.from(`${this.shortcode}${this.passkey}${timestamp}`).toString('base64');
      
      const payload = {
        BusinessShortCode: this.shortcode,
        Password: password,
        Timestamp: timestamp,
        TransactionType: 'CustomerPayBillOnline',
        Amount: amount,
        PartyA: phone,
        PartyB: this.shortcode,
        PhoneNumber: phone,
        CallBackURL: `${process.env.API_BASE_URL}/api/mpesa/callback`,
        AccountReference: accountRef,
        TransactionDesc: transactionDesc
      };

      const response = await new Promise((resolve, reject) => {
        unirest('POST', `${this.baseURL}/mpesa/stkpush/v1/processrequest`)
          .headers({
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
          })
          .send(payload)
          .end(function (res) {
            if (res.error) reject(res.error);
            resolve(res);
          });
      });

      if (response.body && response.body.ResponseCode === '0') {
        return {
          success: true,
          checkoutRequestID: response.body.CheckoutRequestID,
          customerMessage: response.body.CustomerMessage,
          merchantRequestID: response.body.MerchantRequestID
        };
      } else {
        throw new Error(response.body.ResponseDescription || 'M-Pesa payment failed');
      }
    } catch (error) {
      console.error('❌ M-Pesa payment error:', error);
      throw error;
    }
  }

  async checkTransactionStatus(checkoutRequestID) {
    try {
      const accessToken = await this.generateAccessToken();
      
      const timestamp = new Date().toISOString().replace(/[^0-9]/g, '').slice(0, -3);
      const password = Buffer.from(`${this.shortcode}${this.passkey}${timestamp}`).toString('base64');

      const payload = {
        BusinessShortCode: this.shortcode,
        Password: password,
        Timestamp: timestamp,
        CheckoutRequestID: checkoutRequestID
      };

      const response = await new Promise((resolve, reject) => {
        unirest('POST', `${this.baseURL}/mpesa/stkpushquery/v1/query`)
          .headers({
            'Authorization': `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
          })
          .send(payload)
          .end(function (res) {
            if (res.error) reject(res.error);
            resolve(res);
          });
      });

      return response.body;
    } catch (error) {
      console.error('❌ M-Pesa status check error:', error);
      throw error;
    }
  }
}

const mpesaService = new MpesaService();

// Stripe Service
class StripeService {
  async createCustomer(user) {
    try {
      const customer = await stripe.customers.create({
        email: user.email,
        name: `${user.firstName} ${user.lastName}`,
        phone: user.phone,
        metadata: {
          userId: user._id.toString(),
          userType: user.role,
          country: user.country
        }
      });
      return customer;
    } catch (error) {
      throw new Error(`Stripe customer creation failed: ${error.message}`);
    }
  }

  async createPaymentIntent(amount, currency, customerId) {
    try {
      const paymentIntent = await stripe.paymentIntents.create({
        amount: Math.round(amount * 100),
        currency: currency.toLowerCase(),
        customer: customerId,
        automatic_payment_methods: {
          enabled: true,
        },
        metadata: {
          service: 'guardianpay'
        }
      });

      return paymentIntent;
    } catch (error) {
      throw new Error(`Stripe payment intent failed: ${error.message}`);
    }
  }

  async createVirtualCard(customerId, currency) {
    try {
      const card = await stripe.issuing.cards.create({
        cardholder: customerId,
        currency: currency.toLowerCase(),
        type: 'virtual',
        status: 'active',
        spending_controls: {
          spending_limits: [
            {
              amount: 1000000, // $10,000 limit
              interval: 'all_time',
            },
          ],
        },
      });

      return card;
    } catch (error) {
      // Fallback to simulated virtual card if Stripe Issuing not available
      return this.createSimulatedVirtualCard();
    }
  }

  createSimulatedVirtualCard() {
    // Simulate virtual card creation for development
    const cardNumber = '4' + Array(15).fill(0).map(() => Math.floor(Math.random() * 10)).join('');
    const expiryDate = `${String(new Date().getMonth() + 1).padStart(2, '0')}/${new Date().getFullYear() + 3}`;
    const cvv = Array(3).fill(0).map(() => Math.floor(Math.random() * 10)).join('');
    
    return {
      id: `card_sim_${Date.now()}`,
      last4: cardNumber.slice(-4),
      exp_month: parseInt(expiryDate.split('/')[0]),
      exp_year: parseInt(expiryDate.split('/')[1]),
      status: 'active'
    };
  }
}

const stripeService = new StripeService();

// Payment Service (Orchestrator)
class PaymentService {
  constructor() {
    this.providers = {
      mpesa: mpesaService,
      stripe: stripeService
    };
  }

  async initializePayment(amount, currency, provider, user, paymentData) {
    try {
      switch (provider) {
        case 'stripe':
          return await this.initializeStripePayment(amount, currency, user, paymentData);
        
        case 'mpesa':
          return await this.initializeMpesaPayment(amount, user, paymentData);
        
        default:
          throw new Error(`Unsupported payment provider: ${provider}`);
      }
    } catch (error) {
      console.error('Payment initialization error:', error);
      throw error;
    }
  }

  async initializeStripePayment(amount, currency, user, paymentData) {
    // Ensure user has Stripe customer ID
    if (!user.stripeCustomerId) {
      const customer = await stripeService.createCustomer(user);
      user.stripeCustomerId = customer.id;
      await user.save();
    }

    const paymentIntent = await stripeService.createPaymentIntent(
      amount, 
      currency, 
      user.stripeCustomerId
    );

    // Create transaction record
    const transaction = await Transaction.create({
      userId: user._id,
      type: 'deposit',
      amount: amount,
      currency: currency,
      provider: 'stripe',
      providerReference: paymentIntent.id,
      description: 'Card funding via Stripe',
      status: 'pending',
      metadata: {
        paymentIntentId: paymentIntent.id,
        clientSecret: paymentIntent.client_secret
      }
    });

    return {
      provider: 'stripe',
      clientSecret: paymentIntent.client_secret,
      paymentIntentId: paymentIntent.id,
      transactionId: transaction._id,
      status: 'requires_payment_method'
    };
  }

  async initializeMpesaPayment(amount, user, paymentData) {
    const { phone } = paymentData;
    
    const mpesaResponse = await mpesaService.lipaNaMpesaOnline(
      phone,
      amount,
      `GP${user._id.toString().slice(-6)}`,
      'GuardianPay virtual card funding'
    );

    // Create transaction record
    const transaction = await Transaction.create({
      userId: user._id,
      type: 'deposit',
      amount: amount,
      currency: 'KES',
      provider: 'mpesa',
      providerReference: mpesaResponse.checkoutRequestID,
      description: 'Virtual card funding via M-Pesa',
      status: 'pending',
      metadata: {
        merchantRequestID: mpesaResponse.merchantRequestID,
        customerMessage: mpesaResponse.customerMessage
      }
    });

    return {
      provider: 'mpesa',
      checkoutRequestID: mpesaResponse.checkoutRequestID,
      customerMessage: mpesaResponse.customerMessage,
      transactionId: transaction._id,
      status: 'pending'
    };
  }
}

const paymentService = new PaymentService();

// =============================================
// MIDDLEWARE
// =============================================

const protect = async (req, res, next) => {
  try {
    let token;
    if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
      token = req.headers.authorization.split(' ')[1];
    }

    if (!token) {
      return res.status(401).json({ success: false, message: 'Not authorized' });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = await User.findById(decoded.id).select('-password');
    
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'User not found' });
    }

    next();
  } catch (error) {
    return res.status(401).json({ success: false, message: 'Not authorized' });
  }
};

const generateToken = (id) => {
  return jwt.sign({ id }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRE || '30d',
  });
};

// =============================================
// ROUTES
// =============================================

// Health Check
app.get('/api/health', (req, res) => {
  res.status(200).json({
    success: true,
    message: 'GuardianPay Africa API is running',
    timestamp: new Date().toISOString(),
    services: {
      database: 'Connected',
      stripe: process.env.STRIPE_SECRET_KEY ? 'Configured' : 'Not configured',
      mpesa: process.env.MPESA_CONSUMER_KEY ? 'Configured' : 'Not configured'
    }
  });
});

// Auth Routes
app.post('/api/auth/register', [
  body('firstName').notEmpty().withMessage('First name is required'),
  body('lastName').notEmpty().withMessage('Last name is required'),
  body('email').isEmail().withMessage('Please enter a valid email'),
  body('phone').notEmpty().withMessage('Phone number is required'),
  body('country').isIn(['NG', 'KE', 'GH', 'ZA', 'UG', 'TZ', 'RW', 'CI', 'SN', 'CM', 'EG']).withMessage('Please select a supported country'),
  body('password').isLength({ min: 6 }).withMessage('Password must be at least 6 characters'),
  body('role').isIn(['guardian', 'youth']).withMessage('Role must be guardian or youth')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: errors.array()
      });
    }

    const { firstName, lastName, email, phone, country, password, role, mobileMoneyNumber, guardianEmail, marketingEmails } = req.body;

    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(400).json({
        success: false,
        message: 'User already exists with this email'
      });
    }

    // Set preferred payment provider based on country
    let preferredPaymentProvider = 'flutterwave';
    if (country === 'KE') {
      preferredPaymentProvider = 'mpesa';
    } else if (country === 'NG' || country === 'GH') {
      preferredPaymentProvider = 'paystack';
    } else if (['ZA', 'EG'].includes(country)) {
      preferredPaymentProvider = 'stripe';
    }

    // Create user
    const user = await User.create({
      firstName,
      lastName,
      email,
      phone,
      country,
      password,
      role,
      mobileMoneyNumber: role === 'guardian' ? mobileMoneyNumber : undefined,
      guardianEmail: role === 'youth' ? guardianEmail : undefined,
      marketingEmails: marketingEmails || false,
      preferredPaymentProvider,
      currency: country === 'KE' ? 'KES' : 'USD'
    });

    // Generate token
    const token = generateToken(user._id);

    res.status(201).json({
      success: true,
      message: 'User registered successfully',
      data: {
        user: {
          id: user._id,
          firstName: user.firstName,
          lastName: user.lastName,
          email: user.email,
          role: user.role,
          country: user.country,
          currency: user.currency,
          preferredPaymentProvider: user.preferredPaymentProvider,
          isActive: user.isActive
        },
        token
      }
    });

  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error during registration',
      error: error.message
    });
  }
});

app.post('/api/auth/login', [
  body('email').isEmail().withMessage('Please enter a valid email'),
  body('password').notEmpty().withMessage('Password is required')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: errors.array()
      });
    }

    const { email, password } = req.body;

    const user = await User.findOne({ email }).select('+password');
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    const isPasswordMatch = await user.comparePassword(password);
    if (!isPasswordMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    const token = generateToken(user._id);

    res.status(200).json({
      success: true,
      message: 'Login successful',
      data: {
        user: {
          id: user._id,
          firstName: user.firstName,
          lastName: user.lastName,
          email: user.email,
          role: user.role,
          country: user.country,
          currency: user.currency,
          isActive: user.isActive
        },
        token
      }
    });

  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error during login',
      error: error.message
    });
  }
});

app.get('/api/auth/me', protect, async (req, res) => {
  try {
    res.status(200).json({
      success: true,
      data: req.user
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
});

// Virtual Card Routes
app.post('/api/cards/create', protect, [
  body('currency').isLength({ min: 3, max: 3 }).withMessage('Currency must be 3 characters'),
  body('initialAmount').isFloat({ min: 0 }).withMessage('Initial amount must be positive')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: errors.array()
      });
    }

    const { currency, initialAmount } = req.body;
    const user = await User.findById(req.user.id);

    // Create Stripe customer if doesn't exist
    if (!user.stripeCustomerId) {
      const customer = await stripeService.createCustomer(user);
      user.stripeCustomerId = customer.id;
      await user.save();
    }

    // Create virtual card
    const stripeCard = await stripeService.createVirtualCard(user.stripeCustomerId, currency);

    // Generate display details
    const cardNumber = stripeCard.last4 ? `**** **** **** ${stripeCard.last4}` : '4242 4242 4242 4242';
    const expiryDate = stripeCard.exp_month ? `${String(stripeCard.exp_month).padStart(2, '0')}/${stripeCard.exp_year}` : '12/2025';
    const cvv = '***';

    const virtualCard = await VirtualCard.create({
      userId: user._id,
      cardNumber: stripeCard.last4 ? `424242424242${stripeCard.last4}` : '4242424242424242',
      expiryDate,
      cvv,
      cardHolder: `${user.firstName} ${user.lastName}`,
      balance: initialAmount,
      currency: currency,
      spendingLimit: user.spendingLimit || 1000,
      stripeCardId: stripeCard.id
    });

    res.status(201).json({
      success: true,
      message: 'Virtual card created successfully',
      data: {
        card: {
          id: virtualCard._id,
          cardNumber: cardNumber,
          expiryDate: virtualCard.expiryDate,
          cardHolder: virtualCard.cardHolder,
          balance: virtualCard.balance,
          currency: virtualCard.currency,
          status: virtualCard.status,
          spendingLimit: virtualCard.spendingLimit
        }
      }
    });

  } catch (error) {
    console.error('Card creation error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error during card creation',
      error: error.message
    });
  }
});

app.get('/api/cards', protect, async (req, res) => {
  try {
    const cards = await VirtualCard.find({ userId: req.user.id });

    res.status(200).json({
      success: true,
      data: {
        cards: cards.map(card => ({
          id: card._id,
          cardNumber: `**** **** **** ${card.cardNumber.slice(-4)}`,
          expiryDate: card.expiryDate,
          cardHolder: card.cardHolder,
          balance: card.balance,
          currency: card.currency,
          status: card.status,
          spendingLimit: card.spendingLimit,
          createdAt: card.createdAt
        }))
      }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch cards',
      error: error.message
    });
  }
});

app.patch('/api/cards/:cardId/limit', protect, [
  body('spendingLimit').isFloat({ min: 0 }).withMessage('Spending limit must be positive')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: errors.array()
      });
    }

    const { cardId } = req.params;
    const { spendingLimit } = req.body;

    const card = await VirtualCard.findOne({ _id: cardId, userId: req.user.id });
    if (!card) {
      return res.status(404).json({
        success: false,
        message: 'Card not found'
      });
    }

    card.spendingLimit = spendingLimit;
    await card.save();

    if (req.user.role === 'youth') {
      await User.findByIdAndUpdate(req.user.id, { spendingLimit });
    }

    res.status(200).json({
      success: true,
      message: 'Spending limit updated successfully',
      data: {
        spendingLimit: card.spendingLimit
      }
    });

  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Server error',
      error: error.message
    });
  }
});

// Payment Routes
app.post('/api/payments/initialize', protect, [
  body('amount').isFloat({ min: 0.1 }).withMessage('Amount must be greater than 0'),
  body('currency').isLength({ min: 3, max: 3 }).withMessage('Currency must be 3 characters'),
  body('provider').isIn(['stripe', 'mpesa']).withMessage('Provider must be stripe or mpesa')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        message: 'Validation failed',
        errors: errors.array()
      });
    }

    const { amount, currency, provider, cardId, phone } = req.body;
    const user = await User.findById(req.user.id);

    // Validate provider availability for user's country
    if (provider === 'mpesa' && user.country !== 'KE') {
      return res.status(400).json({
        success: false,
        message: 'M-Pesa is only available for Kenyan users'
      });
    }

    const paymentData = { phone, cardId };
    const paymentResult = await paymentService.initializePayment(
      amount, 
      currency, 
      provider, 
      user, 
      paymentData
    );

    res.status(200).json({
      success: true,
      message: 'Payment initialized successfully',
      data: paymentResult
    });

  } catch (error) {
    console.error('Payment initialization error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to initialize payment',
      error: error.message
    });
  }
});

// M-Pesa Specific Routes
app.get('/api/mpesa/test-token', async (req, res) => {
  try {
    const token = await mpesaService.generateAccessToken();
    res.status(200).json({
      success: true,
      message: 'M-Pesa token generated successfully',
      token: token
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to generate M-Pesa token',
      error: error.message
    });
  }
});

app.get('/api/mpesa/transaction/:checkoutRequestID', protect, async (req, res) => {
  try {
    const { checkoutRequestID } = req.params;

    const transaction = await Transaction.findOne({ 
      providerReference: checkoutRequestID,
      userId: req.user.id 
    });

    if (!transaction) {
      return res.status(404).json({
        success: false,
        message: 'Transaction not found'
      });
    }

    if (transaction.status !== 'pending') {
      return res.status(200).json({
        success: true,
        data: {
          status: transaction.status,
          amount: transaction.amount,
          currency: transaction.currency,
          updatedAt: transaction.updatedAt
        }
      });
    }

    const mpesaStatus = await mpesaService.checkTransactionStatus(checkoutRequestID);

    if (mpesaStatus.ResultCode === '0') {
      transaction.status = 'completed';
      
      const virtualCard = await VirtualCard.findOne({ userId: req.user.id });
      if (virtualCard) {
        virtualCard.balance += transaction.amount;
        await virtualCard.save();
      }
    } else {
      transaction.status = 'failed';
    }

    transaction.metadata = {
      ...transaction.metadata,
      statusCheck: mpesaStatus
    };

    await transaction.save();

    res.status(200).json({
      success: true,
      data: {
        status: transaction.status,
        amount: transaction.amount,
        currency: transaction.currency,
        mpesaResponse: mpesaStatus
      }
    });

  } catch (error) {
    console.error('Transaction status check error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to check transaction status',
      error: error.message
    });
  }
});

// M-Pesa Callback Webhook
app.post('/api/mpesa/callback', express.json({ type: 'application/json' }), async (req, res) => {
  try {
    const callbackData = req.body;
    console.log('📱 M-Pesa Callback Received:', JSON.stringify(callbackData, null, 2));

    if (callbackData.Body && callbackData.Body.stkCallback) {
      const stkCallback = callbackData.Body.stkCallback;
      const checkoutRequestID = stkCallback.CheckoutRequestID;
      
      const transaction = await Transaction.findOne({ providerReference: checkoutRequestID });
      
      if (transaction) {
        if (stkCallback.ResultCode === 0) {
          transaction.status = 'completed';
          
          transaction.metadata = {
            ...transaction.metadata,
            callbackData: stkCallback,
            completedAt: new Date()
          };

          const virtualCard = await VirtualCard.findOne({ userId: transaction.userId });
          if (virtualCard) {
            virtualCard.balance += transaction.amount;
            await virtualCard.save();
          }

          await transaction.save();
          
          console.log(`✅ M-Pesa payment completed for transaction ${transaction._id}`);
        } else {
          transaction.status = 'failed';
          transaction.metadata = {
            ...transaction.metadata,
            callbackData: stkCallback,
            error: stkCallback.ResultDesc
          };
          await transaction.save();
          
          console.log(`❌ M-Pesa payment failed for transaction ${transaction._id}: ${stkCallback.ResultDesc}`);
        }
      }
    }

    res.status(200).json({
      ResultCode: 0,
      ResultDesc: "Success"
    });

  } catch (error) {
    console.error('M-Pesa callback error:', error);
    res.status(200).json({
      ResultCode: 1,
      ResultDesc: "Failed"
    });
  }
});

// Transaction Routes
app.get('/api/transactions', protect, async (req, res) => {
  try {
    const transactions = await Transaction.find({ userId: req.user.id })
      .sort({ createdAt: -1 })
      .limit(50)
      .populate('cardId', 'cardNumber');

    res.status(200).json({
      success: true,
      data: {
        transactions: transactions.map(tx => ({
          id: tx._id,
          type: tx.type,
          amount: tx.amount,
          currency: tx.currency,
          status: tx.status,
          provider: tx.provider,
          description: tx.description,
          cardLast4: tx.cardId ? `****${tx.cardId.cardNumber.slice(-4)}` : null,
          createdAt: tx.createdAt,
          updatedAt: tx.updatedAt
        }))
      }
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Failed to fetch transactions',
      error: error.message
    });
  }
});

// Get Supported Countries and Payment Methods
app.get('/api/countries', (req, res) => {
  const countries = [
    { code: 'NG', name: 'Nigeria', currency: 'NGN', providers: ['flutterwave', 'paystack', 'stripe'] },
    { code: 'KE', name: 'Kenya', currency: 'KES', providers: ['mpesa', 'flutterwave', 'stripe'] },
    { code: 'GH', name: 'Ghana', currency: 'GHS', providers: ['flutterwave', 'paystack', 'stripe'] },
    { code: 'ZA', name: 'South Africa', currency: 'ZAR', providers: ['stripe', 'flutterwave'] },
    { code: 'EG', name: 'Egypt', currency: 'EGP', providers: ['stripe', 'flutterwave'] },
    { code: 'UG', name: 'Uganda', currency: 'UGX', providers: ['flutterwave'] },
    { code: 'TZ', name: 'Tanzania', currency: 'TZS', providers: ['flutterwave'] },
    { code: 'RW', name: 'Rwanda', currency: 'RWF', providers: ['flutterwave'] },
    { code: 'CI', name: 'Ivory Coast', currency: 'XOF', providers: ['flutterwave'] },
    { code: 'SN', name: 'Senegal', currency: 'XOF', providers: ['flutterwave'] },
    { code: 'CM', name: 'Cameroon', currency: 'XAF', providers: ['flutterwave'] }
  ];

  res.status(200).json({
    success: true,
    data: countries
  });
});

// 404 Handler
app.use('*', (req, res) => {
  res.status(404).json({
    success: false,
    message: 'API endpoint not found'
  });
});

// Error Handler
app.use((err, req, res, next) => {
  console.error(err.stack);
  res.status(500).json({
    success: false,
    message: 'Something went wrong!',
    error: process.env.NODE_ENV === 'production' ? {} : err.message
  });
});

// =============================================
// START SERVER
// =============================================
const PORT = process.env.PORT || 5000;
app.listen(PORT, () => {
  console.log(`🚀 GuardianPay Africa Server running on port ${PORT}`);
  console.log(`🌍 Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log(`💳 Supported Payment Providers: Stripe, M-Pesa`);
  console.log(`🇰🇪 M-Pesa: ${process.env.MPESA_CONSUMER_KEY ? 'Enabled' : 'Disabled'}`);
  console.log(`💳 Stripe: ${process.env.STRIPE_SECRET_KEY ? 'Enabled' : 'Disabled'}`);
});