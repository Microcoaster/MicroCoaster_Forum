'use strict';

const express = require('express');
const auth = require('../auth');
const warranty = require('../warranty');

module.exports = (db) => {
  const router = express.Router();

  const page = (req, res, extra = {}) =>
    res.render('activate', {
      title: req.t('warranty.title'),
      nav: 'tickets',
      active: warranty.forUser(db, req.user.id) || (req.user.role === 'premium' ? { legacy: true } : null),
      value: '',
      error: null,
      ...extra,
    });

  router.get('/activate', auth.requireUser, (req, res) => page(req, res));

  // Seuls les essais ratés comptent : cinq par heure et par compte, pour qu'un
  // code ne puisse pas être deviné à force de tentatives.
  router.post('/activate', auth.requireUser, auth.rateLimit('activate', 5, 3600, { manual: true }), (req, res) => {
    const value = String(req.body.code || '').trim().slice(0, 40);
    const result = warranty.redeem(db, req.user, value);
    if (result.error) {
      req.rateHit();
      return page(req, res.status(400), { value, error: req.t(`warranty.error_${result.error}`) });
    }
    req.rateClear();
    res.flash('success', 'warranty.activated');
    res.redirect('/activate');
  });

  return router;
};
