import { createECDH } from 'node:crypto'
import { z } from 'zod'

const email = z.email()

function validEmailContact(url) {
  if (url.host) return false
  try {
    return email.safeParse(decodeURIComponent(url.pathname)).success
  } catch {
    return false
  }
}

function validKeyPair(publicKey, privateKey) {
  if (!/^[\w-]{87}$/.test(publicKey ?? '') || !/^[\w-]{43}$/.test(privateKey ?? '')) return false

  const privateBytes = Buffer.from(privateKey, 'base64url')
  if (privateBytes.toString('base64url') !== privateKey) return false
  try {
    const curve = createECDH('prime256v1')
    curve.setPrivateKey(privateBytes)
    return curve.getPublicKey('base64url') === publicKey
  } catch {
    return false
  }
}

export function readVapidDetails(env) {
  const { VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey, VAPID_SUBJECT: subject } = env
  if (!publicKey && !privateKey && !subject) return null

  const url = URL.parse(subject ?? '')
  const validSubject = url && !url.username && !url.password &&
    ((url.protocol === 'https:' && url.hostname) || (url.protocol === 'mailto:' && validEmailContact(url)))
  if (!validSubject || !validKeyPair(publicKey, privateKey)) {
    console.warn('Wicket push disabled because its VAPID configuration is incomplete or invalid.')
    return null
  }

  return { subject, publicKey, privateKey }
}
