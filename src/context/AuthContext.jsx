"use client"

import React, { createContext, useContext, useEffect, useState } from 'react'
import pb from '@/lib/zep-pocketbase'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(pb.authStore.model || null)
  const [isLoading, setIsLoading] = useState(false)
  const [isOpen, setIsOpen] = useState(false)

  useEffect(() => {
    const onChange = () => setUser(pb.authStore.model || null)
    pb.authStore.onChange(onChange)
    return () => {
      try {
        pb.authStore.offChange(onChange)
      } catch (e) {}
    }
  }, [])

  const login = async (identity, password) => {
    setIsLoading(true)
    try {
      const authData = await pb.collection('users').authWithPassword(identity, password)
      setUser(pb.authStore.model || authData.record || null)
      setIsOpen(false)
      return { ok: true, authData }
    } catch (err) {
      return { ok: false, error: err }
    } finally {
      setIsLoading(false)
    }
  }

  const register = async ({ email, password, passwordConfirm, username, name, phone_no, country }) => {
    setIsLoading(true)
    try {
      // create user record (PocketBase requires passwordConfirm)
      const record = await pb.collection('users').create({
        email,
        password,
        passwordConfirm: passwordConfirm || password,
        username: username || email,
        name,
        phone_no,
        // The users collection has no `country` field; `location` holds it.
        location: country,
      })
      // auto-login after register
      await pb.collection('users').authWithPassword(email, password)
      setUser(pb.authStore.model || record)
      setIsOpen(false)
      return { ok: true, record }
    } catch (err) {
      return { ok: false, error: err }
    } finally {
      setIsLoading(false)
    }
  }

  // Saves fields on the signed-in user's own record (the users update rule allows it) and refreshes the session.
  const updateProfile = async (fields) => {
    const current = pb.authStore.model
    if (!current) throw new Error('Not signed in')
    const updated = await pb.collection('users').update(current.id, fields)
    pb.authStore.save(pb.authStore.token, updated)
    setUser(updated)
    return updated
  }

  const logout = () => {
    pb.authStore.clear()
    setUser(null)
  }

  const openAuthModal = () => setIsOpen(true)
  const closeAuthModal = () => setIsOpen(false)

  const googleAuth = async () => {
    if (typeof window === 'undefined') return
    // Prefer the SDK flow, but fall back to a full redirect if the SDK popup/iframe fails.
    try {
      const authData = await pb.collection('users').authWithOAuth2({ provider: 'google' })
      // PocketBase's Google mapping fills only the username: save Google's name if the account has none yet.
      const googleName = authData?.meta?.name
      if (googleName && !authData.record?.name) {
        try {
          const updated = await pb.collection('users').update(authData.record.id, { name: googleName })
          pb.authStore.save(pb.authStore.token, updated)
        } catch (err) {
          console.warn('Could not save the Google name', err)
        }
      }
      // update local state and close modal on success
      setUser(pb.authStore.model || authData.record || null)
      setIsOpen(false)
      return { ok: true, authData }
    } catch (err) {
      console.warn('authWithOAuth2 failed, falling back to redirect flow', err)
    }

    try {
      const methods = await pb.collection('users').listAuthMethods()
      const provider = methods?.oauth2?.providers?.find((p) => p.name === 'google')
      const url = provider?.authURL || provider?.authUrl
      if (url) {
        // close modal before redirecting
        setIsOpen(false)
        // Some authURL values may be missing redirect_uri; let PocketBase handle it when possible.
        window.location.href = url
      } else {
        console.error('Google auth provider URL not available', methods)
      }
    } catch (err) {
      console.error('Failed to initiate Google OAuth redirect', err)
    }
  }

  return (
    <AuthContext.Provider
      value={{ user, isLoading, login, register, logout, isOpen, openAuthModal, closeAuthModal, googleAuth, updateProfile }}
    >
      {children}
    </AuthContext.Provider>
  )
}

export const useAuth = () => useContext(AuthContext)

export default AuthContext
