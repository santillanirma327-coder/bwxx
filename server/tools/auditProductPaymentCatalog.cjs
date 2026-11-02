'use strict';
// Inventory only: "implemented" describes a settlement route, not a claim of live eligibility or acceptance.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const products = Object.values(JSON.parse(fs.readFileSync(path.join(root,'data/config/config/charge_data.json'),'utf8')).product);
const handlers = {1:'welfare/gift100',2:'welfare/gift101',3:'welfare/gift102',4:'snapup/exact-sku',5:'welfare/growth-fund',7:'recharge/privilege',
  8:'welfare/premium-fund-and-card',9:'welfare/gift103',10:'limitedGifts/cultivation',11:'limitedGifts/level',14:'limitedOfferGifts/native19035/original-terms',15:'artifactOffers/native19076/original-term-price',18:'fashionJadeOffers/native19083/original-terms',23:'fashionJadeOffers/native19091/original-terms',12:'limitedMarkets/native19031/original-terms',21:'limitedMarkets/native19301/original-terms',16:'jingzhouChamber/native19074/original-terms',19:'luoyangGifts/native31601',32:'welfare/gift104',34:'dsoSkin/exact-sku'};
const artifactTerms = Object.values(JSON.parse(fs.readFileSync(path.join(root,'data/config/config/activity_data.json'),'utf8'))['2']).filter(t=>t.type===26);
const artifactPrices = [...new Set(artifactTerms.map(t=>Number(t.rules.slice(2,-2).split(',')[2])))].sort((a,b)=>a-b);
const ids = new Set();
const entries = products.map(p => {
  assert.ok(Number.isSafeInteger(p.id)&&p.id>0&&!ids.has(p.id)); ids.add(p.id);
  assert.ok(Number.isSafeInteger(p.price)&&p.price>0&&Number.isSafeInteger(p.price*10));
  if(p.type===0)assert.equal(p.gold,p.price*10);
  const handler = p.type===38&&p.id===3804 ? 'shuTreasureGift/native19233/original-terms' : p.type===20&&p.id===1303 ? 'jadeMine/order' : p.type===22&&p.id===1304 ? 'maze/order' : p.type===40&&p.id===1306 ? 'mingzhao/order' : handlers[p.type];
  return {productId:p.id,type:p.type,name:p.name,priceYuan:p.price,costGold:p.type===15?null:p.type===0?0:p.price*10,
    ...(p.type===15?{pricing:'original-active-term',termPricesYuan:artifactPrices,termCostsGold:artifactPrices.map(p=>p*10)}:{}),
    payment:p.type===0?'ordinary-topup':'gold',implementation:p.type===0?'ordinary-topup':handler?'implemented':p.type===10||p.type===11?'limited-eligibility-pending':'pending',
    handler:handler??null};
});
const counts = Object.fromEntries(['ordinary-topup','implemented','limited-eligibility-pending','pending'].map(k=>[k,entries.filter(p=>p.implementation===k).length]));
const file=path.join(root,'data/runtime-verification/product-payment-catalog.json'); fs.mkdirSync(path.dirname(file),{recursive:true});
fs.writeFileSync(file,JSON.stringify({note:'Route inventory; does not prove SKU eligibility, delivered rewards, native UI or cold durability.',counts,total:entries.length,entries},null,2));
console.log(JSON.stringify({file,total:entries.length,counts}));
