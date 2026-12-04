/**
 * A stand-in for the host's `@kirocrew/app-sdk`: only the names the page uses. The `stub*`
 * exports are test controls; no host module has them.
 */
import type { AppApi, ChatLaunchOptions } from '@kirocrew/app-sdk'

const unstubbed = () => Promise.reject(new Error('stub app-sdk: no API in this test'))

export const stubApi: AppApi = { request: unstubbed, get: unstubbed, post: unstubbed }
export const stubCalls: { chats: ChatLaunchOptions[]; notes: string[] } = { chats: [], notes: [] }

export function resetStubSdk(): void {
  stubApi.request = unstubbed
  stubApi.get = unstubbed
  stubApi.post = unstubbed
  stubCalls.chats = []
  stubCalls.notes = []
}

export function useAppApi(): AppApi {
  return stubApi
}

export function useChatLauncher(): { openChat: (opts?: ChatLaunchOptions) => void } {
  return { openChat: (opts) => void stubCalls.chats.push(opts ?? {}) }
}

export function useNotify(): (message: string) => void {
  return (message) => void stubCalls.notes.push(message)
}
