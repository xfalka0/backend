const express = require('express');
const router = express.Router();
const socialController = require('../controllers/socialController');
const { authenticateToken } = require('../middleware/auth');

// Public/Shared Social Routes
router.get('/social/explore', socialController.getExplore);
router.post('/social/post/:id/like', authenticateToken, socialController.toggleLike);
router.post('/social/story/like/:id', authenticateToken, socialController.toggleStoryLike);
router.get('/social/post/:id/comments', socialController.getPostComments); // Public Read
router.post('/social/post/:id/comments', authenticateToken, socialController.addPostComment);
router.post('/social/comments/:id/like', authenticateToken, socialController.toggleCommentLike);

// User Protected Routes
router.post('/social/post', authenticateToken, socialController.userCreatePost);
router.post('/social/story', authenticateToken, socialController.userCreateStory);

// Admin Routes
const { authorizeRole } = require('../middleware/auth');
router.post('/admin/social/post', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), socialController.adminCreatePost);
router.post('/admin/social/story', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), socialController.adminCreateStory);
router.put('/admin/social/:type/:id', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), socialController.updateSocialContent);
router.patch('/admin/social/:type/:id', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), socialController.updateSocialContent);
router.delete('/admin/social/:type/:id', authenticateToken, authorizeRole('admin', 'super_admin', 'moderator'), socialController.deleteSocialContent);

// Voice Party Rooms router integration
router.use('/party-rooms', require('./partyRooms'));

module.exports = router;
