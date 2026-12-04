// Gives the API helper access to the signed-in Clerk user's session token. Renders nothing.
import { useAuth } from '@clerk/react'
import { useEffect } from 'react'
import { setAuthSource } from '../lib/backend'

export default function AuthBridge() {
  const { isLoaded, isSignedIn, getToken } = useAuth()
  useEffect(() => {
    if (isLoaded) setAuthSource(isSignedIn ? () => getToken() : null)
  }, [isLoaded, isSignedIn, getToken])
  return null
}
