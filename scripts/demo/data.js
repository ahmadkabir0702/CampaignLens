/**
 * The demo brand, written out by hand: who it is, its campaigns, creators
 * and creatives, and how each creative is meant to come out (rated Good,
 * running, wearing out and so on). scripts/demo/build.js turns this into
 * numbers and SQL.
 *
 * Everything here is invented. No real brand, person or post.
 *
 * Ratings: G Good, A Average, P Poor.
 * Days are counted back from the day the demo is loaded (0 = today).
 */
const BRAND = { id: 'demo', name: 'Solara', category: 'Soft drinks', product: 'Solara Mango Fizz', handle: 'solara.lk' };

const CAMPAIGNS = [
  { name: 'Mango Fizz Launch', active: true },
  { name: 'Lime Zero Summer', active: true },
  { name: 'Always On', active: true },
  { name: 'New Year Fizz 2027', active: true },   // planned: has a sign-off, no creatives yet
];

// Fictional creators. `f` is followers.
const CREATORS = [
  { handle: 'nethmi.eats', name: 'Nethmi Eats', f: 184000 },
  { handle: 'kavi.onthego', name: 'Kavi On The Go', f: 96000 },
  { handle: 'thilini.daily', name: 'Thilini Daily', f: 312000 },
  { handle: 'ravindu.moves', name: 'Ravindu Moves', f: 58000 },
  { handle: 'amas.kitchen.lk', name: "Ama's Kitchen", f: 141000 },
  { handle: 'dj.dulaj', name: 'DJ Dulaj', f: 227000 },
  { handle: 'shenali.styles', name: 'Shenali Styles', f: 73000 },
];

/**
 * key      the name part of the creative id
 * type     BS Brand Say, OS Others Say
 * ct       Video, Photo, Carousel
 * dur      seconds (videos)
 * camp     index into CAMPAIGNS
 * day      posted this many days ago
 * on       platforms it is posted on, with the organic rating wanted there
 * paid     { meta|tt: { from, to, hook, hold, fade, scale } }
 *            from/to  days ago the ads ran (to: 1 = still running)
 *            hook/hold the rating wanted for each
 *            fade     the hook rating it slips to in its last week (wearing out)
 *            scale    relative budget (1 = typical)
 * q        how well made it is, 0 to 1: drives the pre-test score
 * look     what the placeholder image shows
 */
const CREATIVES = [
  // ---- Running and holding up ----------------------------------------
  { key: 'MANGORUSH', type: 'BS', ct: 'Video', dur: 15, camp: 0, day: 26, on: { ig: 'G', fb: 'G', tt: 'G' }, q: 0.86,
    paid: { meta: { from: 24, to: 1, hook: 'G', hold: 'G', scale: 1.6 }, tt: { from: 22, to: 1, hook: 'G', hold: 'G', scale: 1.2 } },
    format: 'product_demo', intent: 'demonstrate', hookDev: 'product_in_use', talent: 'model', style: 'polished', lang: 'sinhala',
    hook: 'A can is cracked open in slow motion and mango pulp bursts toward the camera.', idea: 'Mango burst on opening, friends share a can on a rooftop', look: 'can' },
  { key: 'FIRSTSIP', type: 'BS', ct: 'Video', dur: 9, camp: 0, day: 19, on: { ig: 'G', tt: 'G' }, q: 0.8,
    paid: { meta: { from: 17, to: 1, hook: 'G', hold: 'G', scale: 1.1 } },
    format: 'lifestyle', intent: 'inspire', hookDev: 'face_to_camera', talent: 'everyday_person', style: 'phone_shot', lang: 'sinhala',
    hook: 'A student takes a first sip and her eyes go wide, straight to camera.', idea: 'First-sip reactions from six people, cut fast', look: 'face' },
  { key: 'ZEROSUGAR', type: 'BS', ct: 'Video', dur: 20, camp: 1, day: 12, on: { ig: 'A', fb: 'G', tt: 'G' }, q: 0.74,
    paid: { tt: { from: 10, to: 1, hook: 'G', hold: 'G', scale: 1.3 } },
    format: 'talking_head', intent: 'educate', hookDev: 'question', talent: 'creator', style: 'phone_shot', lang: 'mixed', creatorLed: 'kavi.onthego',
    hook: '"Zero sugar and it still tastes like this?" asks the host, holding the green can.', idea: 'Three things people get wrong about zero sugar drinks', look: 'talk' },

  // ---- Running, rated Poor on paid: needs a new cut --------------------
  { key: 'BRANDFILM', type: 'BS', ct: 'Video', dur: 45, camp: 0, day: 30, on: { ig: 'A', fb: 'A' }, q: 0.47,
    paid: { meta: { from: 28, to: 1, hook: 'P', hold: 'P', scale: 1.8 } },
    format: 'lifestyle', intent: 'inspire', hookDev: 'everyday_moment', talent: 'model', style: 'polished', lang: 'none',
    hook: 'A slow sunrise over a mango orchard with soft music; no product for the first eight seconds.', idea: 'The long brand film cut down from TV', look: 'scene' },
  { key: 'LOGOCARD', type: 'BS', ct: 'Video', dur: 12, camp: 1, day: 14, on: { ig: 'P', fb: 'A', tt: 'P' }, q: 0.38,
    paid: { meta: { from: 12, to: 1, hook: 'P', hold: 'A', scale: 0.9 }, tt: { from: 12, to: 1, hook: 'P', hold: 'P', scale: 0.8 } },
    format: 'animation', intent: 'announce', hookDev: 'text_overlay', talent: 'none', style: 'polished', lang: 'english',
    hook: 'The Solara logo animates in on a plain green background for three seconds.', idea: 'Animated logo, then the Lime Zero can and a price', look: 'logo' },
  { key: 'PRICEDROP', type: 'BS', ct: 'Video', dur: 10, camp: 1, day: 9, on: { fb: 'A', tt: 'A' }, q: 0.55,
    paid: { meta: { from: 8, to: 1, hook: 'A', hold: 'P', scale: 1.0 } },
    format: 'animation', intent: 'promote_offer', hookDev: 'bold_claim', talent: 'none', style: 'polished', lang: 'sinhala',
    hook: '"Rs. 150 this week only" slams onto the screen over a stack of cans.', idea: 'Price offer with a countdown, small text throughout', look: 'offer' },

  // ---- Wearing out: Good at launch, slipping now ------------------------
  { key: 'BEACHDAY', type: 'BS', ct: 'Video', dur: 18, camp: 0, day: 38, on: { ig: 'G', fb: 'G', tt: 'G' }, q: 0.78,
    paid: { meta: { from: 36, to: 1, hook: 'G', hold: 'G', fade: 'A', scale: 2.0 } },
    format: 'lifestyle', intent: 'entertain', hookDev: 'everyday_moment', talent: 'everyday_person', style: 'polished', lang: 'sinhala',
    hook: 'A cooler lid flips open on a beach and four hands reach in at once.', idea: 'A beach afternoon with friends, the cooler as the centre', look: 'beach' },
  { key: 'DANCEBREAK', type: 'OS', ct: 'Video', dur: 22, camp: 0, day: 33, creator: 'dj.dulaj', on: { ig: 'G', tt: 'G' }, q: 0.7,
    paid: { tt: { from: 30, to: 1, hook: 'G', hold: 'G', fade: 'P', scale: 1.5 } },
    format: 'music_video', intent: 'entertain', hookDev: 'dance_performance', talent: 'creator', style: 'phone_shot', lang: 'sinhala',
    hook: 'The beat drops and the creator spins with a can in each hand.', idea: 'A dance challenge to the Mango Fizz jingle', look: 'dance' },

  // ---- Boost ended -------------------------------------------------------
  { key: 'TEASER', type: 'BS', ct: 'Video', dur: 6, camp: 0, day: 52, on: { ig: 'G', fb: 'A', tt: 'G' }, q: 0.72,
    paid: { meta: { from: 50, to: 30, hook: 'G', hold: 'A', scale: 1.2 }, tt: { from: 50, to: 32, hook: 'G', hold: 'G', scale: 0.9 } },
    format: 'animation', intent: 'announce', hookDev: 'unexpected_visual', talent: 'none', style: 'polished', lang: 'none',
    hook: 'A mango drops into still water and the splash freezes into the can shape.', idea: 'Six second teaser before launch', look: 'splash' },
  { key: 'STREETTASTE', type: 'BS', ct: 'Video', dur: 30, camp: 0, day: 44, on: { ig: 'A', fb: 'G' }, q: 0.63,
    paid: { meta: { from: 42, to: 21, hook: 'A', hold: 'A', scale: 1.4 } },
    format: 'testimonial', intent: 'prove', hookDev: 'question', talent: 'everyday_person', style: 'phone_shot', lang: 'sinhala',
    hook: '"Mango juice or Mango Fizz?" A presenter stops people outside a train station.', idea: 'Blind taste test on the street', look: 'street' },
  { key: 'SAMPLING', type: 'OS', ct: 'Video', dur: 35, camp: 0, day: 41, creator: 'kavi.onthego', on: { ig: 'A', tt: 'A' }, q: 0.52,
    paid: { meta: { from: 39, to: 25, hook: 'A', hold: 'P', scale: 0.8 } },
    format: 'ugc', intent: 'announce', hookDev: 'everyday_moment', talent: 'creator', style: 'phone_shot', lang: 'sinhala',
    hook: 'The creator walks through a sampling stall at a mall, camera shaking.', idea: 'A visit to the launch sampling event', look: 'event' },

  // ---- Never boosted, rated well on its own: ready to boost --------------
  { key: 'ICEPOUR', type: 'BS', ct: 'Video', dur: 8, camp: 1, day: 6, on: { ig: 'G', fb: 'G', tt: 'G' }, q: 0.84,
    format: 'product_demo', intent: 'demonstrate', hookDev: 'product_reveal', talent: 'none', style: 'polished', lang: 'none',
    hook: 'Lime Zero pours over ice in extreme close-up with the fizz loud in the sound.', idea: 'One perfect pour, sound-led', look: 'pour' },
  { key: 'RECIPE', type: 'OS', ct: 'Video', dur: 40, camp: 1, day: 8, creator: 'amas.kitchen.lk', on: { ig: 'G', fb: 'G', tt: 'G' }, q: 0.76,
    format: 'tutorial', intent: 'educate', hookDev: 'product_in_use', talent: 'creator', style: 'phone_shot', lang: 'sinhala',
    hook: 'A hand tips Mango Fizz into a jug of crushed ice and mint.', idea: 'A three-step mango mocktail for a family lunch', look: 'recipe' },
  { key: 'GYMBAG', type: 'OS', ct: 'Video', dur: 16, camp: 1, day: 5, creator: 'ravindu.moves', on: { ig: 'G', tt: 'G' }, q: 0.69,
    format: 'ugc', intent: 'demonstrate', hookDev: 'face_to_camera', talent: 'creator', style: 'phone_shot', lang: 'mixed',
    hook: '"What is in my gym bag" and the green can comes out first.', idea: 'Lime Zero as the after-workout drink', look: 'gym' },
  { key: 'OFFICEFRIDGE', type: 'BS', ct: 'Video', dur: 14, camp: 2, day: 11, on: { ig: 'G', fb: 'A' }, q: 0.71,
    format: 'lifestyle', intent: 'entertain', hookDev: 'problem', talent: 'everyday_person', style: 'phone_shot', lang: 'sinhala',
    hook: 'Someone opens the office fridge at 3pm and finds the last can gone.', idea: 'The 3pm slump and the empty fridge', look: 'fridge' },

  // ---- Never boosted, not there yet --------------------------------------
  { key: 'HAULVLOG', type: 'OS', ct: 'Video', dur: 58, camp: 2, day: 16, creator: 'shenali.styles', on: { ig: 'A', tt: 'P' }, q: 0.44,
    format: 'ugc', intent: 'entertain', hookDev: 'everyday_moment', talent: 'creator', style: 'phone_shot', lang: 'sinhala',
    hook: 'A shopping haul begins; the drink appears on the table at 0:31.', idea: 'A weekend haul with the can as a prop', look: 'haul' },
  { key: 'MORNINGSHOW', type: 'OS', ct: 'Video', dur: 28, camp: 2, day: 20, creator: 'thilini.daily', on: { ig: 'A', fb: 'A', tt: 'A' }, q: 0.58,
    format: 'talking_head', intent: 'educate', hookDev: 'face_to_camera', talent: 'creator', style: 'phone_shot', lang: 'sinhala',
    hook: 'The creator greets her followers from her kitchen and lists her morning routine.', idea: 'A morning routine with a mention at the end', look: 'kitchen' },
  { key: 'UNBOXING', type: 'OS', ct: 'Video', dur: 24, camp: 0, day: 47, creator: 'nethmi.eats', on: { ig: 'P', tt: 'A' }, q: 0.5,
    format: 'ugc', intent: 'announce', hookDev: 'product_reveal', talent: 'creator', style: 'phone_shot', lang: 'sinhala',
    hook: 'A launch gift box is opened on a desk, shot from above.', idea: 'Unboxing the launch kit', look: 'box' },
  { key: 'FANPOST', type: 'OS', ct: 'Video', dur: 13, camp: 2, day: 13, source: 'community', handle: 'colombo.snackers', on: { tt: 'G' }, q: 0.62,
    format: 'ugc', intent: 'entertain', hookDev: 'unexpected_visual', talent: 'everyday_person', style: 'phone_shot', lang: 'sinhala',
    hook: 'A fan freezes Mango Fizz into ice lollies and snaps one in half.', idea: 'A fan turns the drink into ice lollies', look: 'lolly' },

  // ---- Low delivery --------------------------------------------------------
  { key: 'STUDYBREAK', type: 'BS', ct: 'Video', dur: 11, camp: 2, day: 7, on: { ig: 'A', tt: 'A' }, q: 0.66,
    paid: { meta: { from: 4, to: 1, hook: 'G', hold: 'A', scale: 0.12 } },
    format: 'lifestyle', intent: 'entertain', hookDev: 'problem', talent: 'everyday_person', style: 'phone_shot', lang: 'sinhala',
    hook: 'A student drops her head on a pile of books, then a can slides into frame.', idea: 'Exam season study break', look: 'books' },

  // ---- Repurposed cuts ----------------------------------------------------
  { key: 'MANGORUSHSIX', type: 'BS', ct: 'Video', dur: 6, camp: 0, day: 10, on: { ig: 'G', tt: 'G' }, q: 0.82, from: 'MANGORUSH',
    paid: { tt: { from: 8, to: 1, hook: 'G', hold: 'G', scale: 0.9 } },
    format: 'product_demo', intent: 'demonstrate', hookDev: 'product_in_use', talent: 'model', style: 'polished', lang: 'sinhala',
    hook: 'The mango burst, straight in, with the logo on screen from the first frame.', idea: 'Six second cut of Mango Rush', look: 'can' },
  { key: 'BRANDFILMCUT', type: 'BS', ct: 'Video', dur: 15, camp: 0, day: 4, on: { ig: 'G', fb: 'G' }, q: 0.68, from: 'BRANDFILM',
    format: 'lifestyle', intent: 'inspire', hookDev: 'product_in_use', talent: 'model', style: 'polished', lang: 'none',
    hook: 'The cut now opens on the pour, with the orchard as the second shot.', idea: 'A re-cut of the brand film that opens on the product', look: 'scene' },

  // ---- Photos and a carousel ---------------------------------------------
  { key: 'CANLINEUP', type: 'BS', ct: 'Photo', camp: 2, day: 15, on: { ig: 'G', fb: 'A' }, q: 0.7,
    format: 'product_demo', intent: 'announce', hookDev: 'product_reveal', talent: 'none', style: 'polished', lang: 'english',
    hook: 'All three flavours lined up on a bright yellow background.', idea: 'The range in one shot', look: 'lineup' },
  { key: 'POOLSIDE', type: 'OS', ct: 'Photo', camp: 1, day: 9, creator: 'shenali.styles', on: { ig: 'G' }, q: 0.6,
    format: 'lifestyle', intent: 'inspire', hookDev: 'everyday_moment', talent: 'creator', style: 'phone_shot', lang: 'english',
    hook: 'The creator by a pool with the green can held up to the sun.', idea: 'Poolside with Lime Zero', look: 'pool' },
  { key: 'FLAVOURGUIDE', type: 'BS', ct: 'Carousel', slides: 5, camp: 2, day: 18, on: { ig: 'G', fb: 'P' }, q: 0.64,
    format: 'tutorial', intent: 'educate', hookDev: 'question', talent: 'none', style: 'polished', lang: 'english',
    hook: '"Which Solara are you?" on the first slide.', idea: 'A five-slide guide to the three flavours and what to pair them with', look: 'guide' },
  { key: 'MEALDEAL', type: 'BS', ct: 'Photo', camp: 1, day: 3, on: { ig: 'A', fb: 'A' }, q: 0.56,
    format: 'other', intent: 'promote_offer', hookDev: 'bold_claim', talent: 'none', style: 'polished', lang: 'sinhala',
    hook: 'A rice and curry packet next to a can, with a combo price badge.', idea: 'Lunch combo offer', look: 'meal' },
];

// Share of voice: the category and who is in it. All invented.
const SOV = {
  id: 'demo_soft_drinks', name: 'Soft drinks',
  brands: [
    { name: 'Solara', owner: 'Solara Beverages', ours: true, share: [0.19, 0.21, 0.2, 0.24, 0.29, 0.31], pos: 0.74, neg: 0.05, earned: 0.22 },
    { name: 'Bravo Cola', owner: 'Bravo Drinks', share: [0.33, 0.32, 0.34, 0.31, 0.28, 0.27], pos: 0.58, neg: 0.09, earned: 0.31 },
    { name: 'Frutti Up', owner: 'Island Foods', share: [0.18, 0.17, 0.16, 0.16, 0.15, 0.14], pos: 0.66, neg: 0.06, earned: 0.18 },
    { name: 'Kooler', owner: 'Kooler Lanka', share: [0.14, 0.15, 0.14, 0.13, 0.12, 0.13], pos: 0.61, neg: 0.11, earned: 0.14 },
    { name: 'Zing Soda', owner: 'Bravo Drinks', share: [0.1, 0.09, 0.1, 0.1, 0.1, 0.09], pos: 0.55, neg: 0.08, earned: 0.09 },
    { name: 'Thambi Ginger', owner: 'Hill Country Brewers', share: [0.06, 0.06, 0.06, 0.06, 0.06, 0.06], pos: 0.81, neg: 0.03, earned: 0.06 },
  ],
};

module.exports = { BRAND, CAMPAIGNS, CREATORS, CREATIVES, SOV };
