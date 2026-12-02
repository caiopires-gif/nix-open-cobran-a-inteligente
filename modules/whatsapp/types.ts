export type WhatsAppInboundMessage = {
  id: string;
  from: string;
  timestamp: number;
  type: "text" | "audio" | "image" | "document" | "button" | "interactive" | "unknown";
  text: string | null;
  mediaId: string | null;
  mediaMimeType: string | null;
  filename: string | null;
};

export type WhatsAppStatusUpdate = {
  id: string;
  status: "sent" | "delivered" | "read" | "failed";
  timestamp: number;
  recipientId: string;
  errorCode?: string;
  errorTitle?: string;
};

export type WhatsAppRawMessage = {
  from: string;
  id: string;
  timestamp: string;
  type: string;
  text?: { body: string };
  audio?: { id: string; mime_type?: string };
  image?: { id: string; mime_type?: string; caption?: string };
  document?: { id: string; mime_type?: string; filename?: string; caption?: string };
  button?: { text?: string };
  interactive?: {
    button_reply?: { title?: string };
    list_reply?: { title?: string };
  };
  errors?: Array<{ code?: number; title?: string }>;
};

export type WhatsAppWebhook = {
  object: string;
  entry?: Array<{
    id?: string;
    changes?: Array<{
      field?: string;
      value?: {
        messaging_product?: string;
        metadata?: { display_phone_number?: string; phone_number_id?: string };
        contacts?: Array<{ profile?: { name?: string }; wa_id?: string }>;
        messages?: WhatsAppRawMessage[];
        statuses?: Array<{
          id: string;
          status: string;
          timestamp: string;
          recipient_id: string;
          errors?: Array<{ code?: number; title?: string }>;
        }>;
      };
    }>;
  }>;
};
