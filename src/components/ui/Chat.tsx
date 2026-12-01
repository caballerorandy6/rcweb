"use client";

import { PaperAirplaneIcon, XMarkIcon } from "@heroicons/react/24/outline";
import { useState, useEffect, useRef } from "react";
import { useLocale, useTranslations } from "next-intl";
import Image from "next/image";
import { event as trackEvent } from "@/lib/analytics";
import { CHAT_MAX_MESSAGES, CHAT_MAX_USER_CHARS } from "@/lib/chatLimits";

interface Message {
  id: string;
  role: "user" | "assistant";
  content: string;
}

interface ChatProps {
  onClose: () => void;
}

export default function Chat({ onClose }: ChatProps) {
  const t = useTranslations("Chat");
  const locale = useLocale();
  const [messages, setMessages] = useState<Message[]>([
    { id: "welcome", role: "assistant", content: t("welcome") },
  ]);
  const [input, setInput] = useState("");
  const [isLoading, setIsLoading] = useState(false);
  const [hasTrackedEngagement, setHasTrackedEngagement] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  // Non-modal panel: focus moves to the input on open and goes back to
  // the button that opened it on close; the page behind stays usable.
  useEffect(() => {
    openerRef.current = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    return () => {
      const opener = openerRef.current;
      // The floating menu closes when the chat opens, so its button may be gone
      if (opener?.isConnected && opener.offsetParent !== null) opener.focus();
    };
  }, []);

  // Auto-scroll al último mensaje
  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  };

  useEffect(() => {
    scrollToBottom();
  }, [messages]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || isLoading) return;

    const userMessage: Message = {
      id: Date.now().toString(),
      role: "user",
      content: input.trim(),
    };

    setMessages((prev) => [...prev, userMessage]);
    setInput("");
    setIsLoading(true);

    // Track first user engagement with AI Chat
    if (!hasTrackedEngagement) {
      trackEvent({
        action: "ai_chat_engagement",
        category: "engagement",
        label: "first_message",
      });
      setHasTrackedEngagement(true);
    }

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          locale,
          // The welcome line is UI copy, not part of the conversation
          messages: [...messages, userMessage]
            .filter((m) => m.id !== "welcome")
            .slice(-CHAT_MAX_MESSAGES)
            .map((m) => ({ role: m.role, content: m.content })),
        }),
      });

      if (!response.ok) {
        throw new Error("Failed to get response");
      }

      const reader = response.body?.getReader();
      const decoder = new TextDecoder();
      let assistantMessage = "";

      const assistantId = (Date.now() + 1).toString();
      setMessages((prev) => [
        ...prev,
        {
          id: assistantId,
          role: "assistant",
          content: "",
        },
      ]);

      if (reader) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;

          const chunk = decoder.decode(value);
          assistantMessage += chunk;

          setMessages((prev) =>
            prev.map((msg) =>
              msg.id === assistantId
                ? { ...msg, content: assistantMessage }
                : msg
            )
          );
        }
      }
    } catch (error) {
      console.error("Error:", error);
      setMessages((prev) => [
        ...prev,
        {
          id: (Date.now() + 1).toString(),
          role: "assistant",
          content: t("error"),
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div
      id="maria-chat"
      role="dialog"
      aria-label={t("dialogLabel")}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
      className="fixed bottom-[calc(5.5rem+env(safe-area-inset-bottom))] right-4 lg:bottom-6 lg:right-6 z-50 w-[calc(100vw-2rem)] lg:w-[calc(100vw-3rem)] max-w-96 h-[600px] max-h-[calc(100dvh-10rem)] lg:max-h-[calc(100dvh-3rem)] bg-gray-900/95 backdrop-blur-xl border border-gold/20 rounded-2xl shadow-2xl flex flex-col animate-slide-up"
    >
      {/* Header */}
      <div className="flex items-center justify-between p-4 border-b border-gold/20">
        <div className="flex items-center gap-3">
          <div className="relative w-10 h-10 rounded-full overflow-hidden ring-2 ring-gold/30">
            <Image
              src="/maria.avif"
              alt=""
              fill
              sizes="40px"
              className="object-cover"
            />
          </div>
          <div>
            <h3 className="text-gold font-iceland text-2xl">{t("title")}</h3>
            <p className="text-xs text-white/50 font-inter">{t("assistant")}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("close")}
          className="p-2 -m-2 rounded-lg text-white/80 hover:text-gold transition-colors"
        >
          <XMarkIcon className="w-6 h-6" />
        </button>
      </div>

      {/* Messages */}
      <div
        role="log"
        aria-live="polite"
        aria-busy={isLoading}
        className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-4"
      >
        {messages.map((message) => (
          <div
            key={message.id}
            className={`flex gap-2 animate-enter ${message.role === "user" ? "justify-end" : "justify-start"}`}
          >
            {/* Avatar para mensajes del asistente */}
            {message.role === "assistant" && (
              <div className="relative w-8 h-8 rounded-full overflow-hidden ring-2 ring-gold/20 shrink-0">
                <Image
                  src="/maria.avif"
                  alt=""
                  fill
                  sizes="32px"
                  className="object-cover"
                />
              </div>
            )}

            <div
              className={`max-w-[75%] p-3 rounded-lg font-inter text-sm ${
                message.role === "user"
                  ? "bg-gold text-gray-900 rounded-br-none"
                  : "bg-gray-800 text-white rounded-bl-none border border-gold/10"
              }`}
            >
              {message.content}
            </div>
          </div>
        ))}

        {isLoading && (
          <div className="flex gap-2 justify-start animate-enter">
            <div className="relative w-8 h-8 rounded-full overflow-hidden ring-2 ring-gold/20 shrink-0">
              <Image
                src="/maria.avif"
                alt=""
                fill
                sizes="32px"
                className="object-cover"
              />
            </div>
            <div className="bg-gray-800 p-3 rounded-lg border border-gold/10">
              {/* Typing indicator */}
              <div role="status" className="flex space-x-2">
                <span className="sr-only">{t("typing")}</span>
                <div aria-hidden="true" className="w-2 h-2 bg-gold rounded-full animate-bounce" />
                <div aria-hidden="true" className="w-2 h-2 bg-gold rounded-full animate-bounce [animation-delay:150ms]" />
                <div aria-hidden="true" className="w-2 h-2 bg-gold rounded-full animate-bounce [animation-delay:300ms]" />
              </div>
            </div>
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Input */}
      <form onSubmit={handleSubmit} className="p-4 border-t border-gold/20">
        <div className="flex gap-2">
          <label htmlFor="maria-chat-input" className="sr-only">
            {t("yourMessage")}
          </label>
          <input
            ref={inputRef}
            id="maria-chat-input"
            name="message"
            type="text"
            autoComplete="off"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            maxLength={CHAT_MAX_USER_CHARS}
            placeholder={t("placeholder")}
            className="flex-1 min-w-0 bg-gray-800 text-white placeholder:text-white/40 px-4 py-2 rounded-lg border border-gold/20 focus:border-gold focus:outline-hidden focus:ring-2 focus:ring-gold/20 font-inter text-sm transition"
            disabled={isLoading}
          />
          <button
            type="submit"
            disabled={isLoading || !input.trim()}
            aria-label={t("send")}
            className="bg-gold text-gray-900 p-2 rounded-lg hover:bg-gold/90 transition hover:scale-105 active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
          >
            <PaperAirplaneIcon className="w-5 h-5" />
          </button>
        </div>
        <p className="text-xs text-white/50 font-inter mt-2 text-center">
          {t("disclaimer")}
        </p>
      </form>
    </div>
  );
}
