// Gives the API helper access to the signed-in Clerk user (session token + email). Renders nothing.
import { useAuth, useUser } from '@clerk/react'
import { useEffect } from 'react'
import { setAuthSource } from '../lib/backend'

export default function AuthBridge() {
  const { isSignedIn, getToken } = useAuth()
  const { user } = useUser()
  const email = user?.primaryEmailAddress?.emailAddress ?? null
  useEffect(() => {
    setAuthSource(isSignedIn ? async () => ({ token: await getToken(), email }) : null)
  }, [isSignedIn, getToken, email])
  return null
}
