const express = require('express');
const { body } = require('express-validator');
const { fundCard, getProviders } = require('../controllers/mobileMoneyController');
const { auth, requireRole } = require('../middleware/auth');

const router = express.Router();

// All routes protected
router.use(auth);

router.get('/providers', getProviders);
router.post('/fund', [
  body('cardId').isMongoId(),
  body('amount').isNumeric().isFloat({ min: 1 }),
  body('mobileMoneyNumber').isMobilePhone(),
  body('provider').isString(),
  body('pin').isLength({ min: 4, max: 4 }).isNumeric()
], requireRole(['guardian']), fundCard);

module.exports = router;