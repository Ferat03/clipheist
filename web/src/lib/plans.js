export const PLANS = [
  {
    id: 'starter',
    name: 'Starter',
    price: 400,
    period: 'one-time',
    tagline: 'For your next few streams.',
    per: '$0.40 per video',
    perks: ['10 videos or streams', 'Up to 20 clips per video', 'MP4 + vertical 9:16 export', 'Credits never expire'],
    cta: 'Get 10 videos'
  },
  {
    id: 'pro',
    name: 'Pro',
    price: 900,
    period: '/month',
    tagline: 'For creators posting every day.',
    per: '$0.15 per video',
    perks: ['60 videos or streams a month', 'Up to 20 clips per video', 'MP4 + vertical 9:16 export', 'Priority processing', 'Cancel anytime'],
    cta: 'Go Pro',
    ribbon: 'Most popular',
    tone: 'featured'
  },
  {
    id: 'lifetime',
    name: 'Lifetime',
    price: 9600,
    anchor: 10800,
    period: 'once',
    tagline: 'Pay once. Clip forever.',
    per: 'Pays for itself in 11 months of Pro',
    perks: ['Unlimited videos and streams', 'Up to 20 clips per video', 'MP4 + vertical 9:16 export', 'Priority processing', 'Every future feature'],
    cta: 'Get Lifetime',
    ribbon: 'Best value',
    tone: 'gold'
  }
];
