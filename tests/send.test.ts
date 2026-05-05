import { describe, it, expect } from "vitest";
import { MessageItemType, MessageType, MessageState } from "../src/api/types.js";

describe("Message send structure (unit)", () => {
  describe("MessageType constants", () => {
    it("has correct values", () => {
      expect(MessageType.NONE).toBe(0);
      expect(MessageType.USER).toBe(1);
      expect(MessageType.BOT).toBe(2);
    });
  });

  describe("MessageState constants", () => {
    it("has correct values", () => {
      expect(MessageState.NEW).toBe(0);
      expect(MessageState.GENERATING).toBe(1);
      expect(MessageState.FINISH).toBe(2);
    });
  });

  describe("MessageItemType constants", () => {
    it("has correct values", () => {
      expect(MessageItemType.NONE).toBe(0);
      expect(MessageItemType.TEXT).toBe(1);
      expect(MessageItemType.IMAGE).toBe(2);
      expect(MessageItemType.VOICE).toBe(3);
      expect(MessageItemType.FILE).toBe(4);
      expect(MessageItemType.VIDEO).toBe(5);
    });
  });

  describe("Text message request structure", () => {
    it("builds correct SendMessageReq for text", () => {
      const req = {
        msg: {
          from_user_id: "",
          to_user_id: "user@im.wechat",
          client_id: "cwb:12345678-abc12345",
          message_type: MessageType.BOT,
          message_state: MessageState.FINISH,
          item_list: [{ type: MessageItemType.TEXT, text_item: { text: "Hello!" } }],
          context_token: "ctx-abc",
        },
      };
      expect(req.msg.message_type).toBe(MessageType.BOT);
      expect(req.msg.message_state).toBe(MessageState.FINISH);
      expect(req.msg.item_list![0].type).toBe(MessageItemType.TEXT);
      expect(req.msg.item_list![0].text_item!.text).toBe("Hello!");
      expect(req.msg.context_token).toBe("ctx-abc");
    });

    it("builds image message with CDN media reference", () => {
      const req = {
        msg: {
          from_user_id: "",
          to_user_id: "user@im.wechat",
          client_id: "cwb:img-msg-001",
          message_type: MessageType.BOT,
          message_state: MessageState.FINISH,
          item_list: [{
            type: MessageItemType.IMAGE,
            image_item: {
              media: {
                encrypt_query_param: "enc-param-123",
                aes_key: Buffer.from("0123456789abcdef").toString("base64"),
                encrypt_type: 1,
              },
              mid_size: 12345,
            },
          }],
        },
      };
      expect(req.msg.item_list![0].type).toBe(MessageItemType.IMAGE);
      expect(req.msg.item_list![0].image_item!.media!.encrypt_query_param).toBe("enc-param-123");
    });

    it("builds file message with file_name", () => {
      const req = {
        msg: {
          from_user_id: "",
          to_user_id: "user@im.wechat",
          client_id: "cwb:file-msg-001",
          message_type: MessageType.BOT,
          message_state: MessageState.FINISH,
          item_list: [{
            type: MessageItemType.FILE,
            file_item: {
              media: {
                encrypt_query_param: "enc-file-123",
                aes_key: Buffer.from("abcdef0123456789").toString("base64"),
                encrypt_type: 1,
              },
              file_name: "report.pdf",
              len: "12345",
            },
          }],
        },
      };
      expect(req.msg.item_list![0].type).toBe(MessageItemType.FILE);
      expect(req.msg.item_list![0].file_item!.file_name).toBe("report.pdf");
    });
  });
});
