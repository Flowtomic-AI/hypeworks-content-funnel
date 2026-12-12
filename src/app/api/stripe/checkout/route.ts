import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getStripe } from '@/lib/stripe'

const ALLOWED_PRICE_IDS = new Set(
  [process.env.STRIPE_PRO_PRICE_ID, process.env.STRIPE_AGENCY_PRICE_ID].filter(Boolean)
)

export async function POST(request: Request) {
  const supabase = await createClient()

  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = await request.json()
  const priceId: string | undefined = body.priceId

  if (!priceId) {
    return NextResponse.json(
      { error: 'priceId is required' },
      { status: 400 }
    )
  }

  // Only allow price IDs that are explicitly configured for this app.
  // Prevents callers from using arbitrary/promotional Stripe price IDs.
  if (!ALLOWED_PRICE_IDS.has(priceId)) {
    return NextResponse.json(
      { error: 'Invalid price ID' },
      { status: 400 }
    )
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('stripe_customer_id')
    .eq('id', user.id)
    .single()

  const stripe = getStripe()
  let customerId = profile?.stripe_customer_id

  if (!customerId) {
    const customer = await stripe.customers.create({
      email: user.email,
      metadata: { supabase_user_id: user.id },
    })
    customerId = customer.id

    await supabase
      .from('profiles')
      .update({ stripe_customer_id: customerId })
      .eq('id', user.id)
  }

  const session = await stripe.checkout.sessions.create({
    customer: customerId,
    line_items: [{ price: priceId, quantity: 1 }],
    mode: 'subscription',
    success_url: `${process.env.NEXT_PUBLIC_APP_URL}/dashboard?checkout=success`,
    cancel_url: `${process.env.NEXT_PUBLIC_APP_URL}/dashboard?checkout=canceled`,
    metadata: { supabase_user_id: user.id },
  })

  return NextResponse.json({ url: session.url })
}
