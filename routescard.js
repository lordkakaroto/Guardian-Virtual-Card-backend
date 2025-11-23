const express = require('express');
const { body } = require('express-validator');
const { 
  createCard, 
  getUserCards, 
  toggleCardStatus, 
  updateCardLimits 
} = require('../controllers/cardController');
const { auth } = require('../middleware/auth');

const router = express.Router();

// All routes protected
router.use(auth);

router.post('/create', [
  body('userId').isMongoId(),
  body('limits.daily').optional().isNumeric(),
  body('limits.weekly').optional().isNumeric(),
  body('limits.monthly').optional().isNumeric()
], createCard);

router.get('/my-cards', getUserCards);
router.put('/:cardId/status', toggleCardStatus);
router.put('/:cardId/limits', updateCardLimits);

module.exports = router;