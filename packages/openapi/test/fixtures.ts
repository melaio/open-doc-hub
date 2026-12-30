// US-H2.2 test documents: Swagger 2.0 (YAML), OpenAPI 3.0 (JSON) and OpenAPI 3.1 (YAML, with x-tagGroups and a
// sub-tag), the 3.1 one changed for a re-import, and an invalid one. Shared with apps/server/test/openapi-sync.test.ts.

export const PETSTORE_20 = `swagger: "2.0"
info:
  title: Petstore
  version: 1.0.0
host: petstore.example.com
basePath: /v1
schemes: [https]
consumes: [application/json]
produces: [application/json]
tags:
  - name: pets
paths:
  /pets:
    get:
      tags: [pets]
      operationId: listPets
      summary: List pets
      parameters:
        - name: limit
          in: query
          required: false
          type: integer
      responses:
        "200":
          description: A list of pets
    post:
      tags: [pets]
      operationId: createPet
      summary: Create a pet
      parameters:
        - name: body
          in: body
          required: true
          schema:
            $ref: "#/definitions/Pet"
      responses:
        "201":
          description: Created
  /pets/{petId}:
    get:
      summary: Info for a pet
      parameters:
        - name: petId
          in: path
          required: true
          type: string
      responses:
        "200":
          description: A pet
definitions:
  Pet:
    type: object
    required: [name]
    properties:
      id:
        type: integer
        readOnly: true
      name:
        type: string
        example: Rex
`;

export const SHOP_30_JSON = JSON.stringify({
  openapi: "3.0.3",
  info: { title: "Shop", version: "2.1.0" },
  servers: [{ url: "https://api.shop.test/v2" }, { url: "https://sandbox.shop.test/v2" }],
  security: [{ bearer: [] }],
  tags: [{ name: "Carts" }],
  paths: {
    "/carts": {
      post: {
        tags: ["Carts"],
        operationId: "createCart",
        summary: "Create a cart",
        requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/Cart" }, example: { items: ["sku-1"] } } } },
        responses: { "201": { description: "Created" } },
      },
    },
    "/carts/{cartId}": {
      parameters: [{ name: "cartId", in: "path", required: true, schema: { type: "string" } }],
      get: {
        tags: ["Carts"],
        operationId: "getCart",
        summary: "Get a cart",
        parameters: [{ name: "X-Request-Id", in: "header", schema: { type: "string", format: "uuid" } }],
        responses: { "200": { description: "The cart" } },
      },
    },
  },
  components: {
    securitySchemes: { bearer: { type: "http", scheme: "bearer" } },
    schemas: { Cart: { type: "object", properties: { id: { type: "string", readOnly: true }, items: { type: "array", items: { type: "string" } } } } },
  },
}, null, 2) + "\n";

const WEBHOOK = `  /webhooks/test:
    post:
      tags: [Webhooks]
      operationId: testWebhook
      summary: Send a test webhook
      responses:
        "204":
          description: Sent
`;

export const PAYMENTS_31 = `openapi: 3.1.0
info:
  title: Payments API
  version: "2026-11"
servers:
  - url: https://pay.example.com
x-tagGroups:
  - name: Money
    tags:
      - Payments
      - Payments/Refunds
tags:
  - name: Payments
  - name: Payments/Refunds
  - name: Webhooks
paths:
  /payments:
    post:
      tags: [Payments]
      operationId: createPayment
      summary: Create a payment
      requestBody:
        content:
          application/json:
            schema:
              type: object
              properties:
                amount:
                  type: integer
                  examples: [1200]
                currency:
                  type: [string, "null"]
                  const: EUR
      responses:
        "201":
          description: Created
  /payments/{id}/refunds:
    post:
      tags: [Payments/Refunds]
      operationId: refundPayment
      summary: Refund a payment
      parameters:
        - name: id
          in: path
          required: true
          schema:
            type: string
      responses:
        "201":
          description: Refunded
${WEBHOOK}  /health:
    get:
      summary: Health
      responses:
        "200":
          description: OK
`;

function swap(text: string, from: string, to: string): string {
  if (!text.includes(from)) throw new Error(`fixture: no ${JSON.stringify(from)}`);
  return text.replace(from, to);
}

/** PAYMENTS_31 after the API changed: listPayments is new, createPayment has a required header and another body
 *  example, testWebhook is gone; refundPayment and GET /health are as they were. */
export const PAYMENTS_31_V2 = [
  (t: string) => swap(t, "  /payments:\n", "  /payments:\n    get:\n      tags: [Payments]\n      operationId: listPayments\n      summary: List payments\n      responses:\n        \"200\":\n          description: Payments\n"),
  (t: string) => swap(t, "      summary: Create a payment\n", "      summary: Create a payment\n      parameters:\n        - name: Idempotency-Key\n          in: header\n          required: true\n          schema:\n            type: string\n            example: k-1\n"),
  (t: string) => swap(t, "examples: [1200]", "examples: [990]"),
  (t: string) => swap(t, WEBHOOK, ""),
].reduce((t, change) => change(t), PAYMENTS_31);

/** US-H2.3: an API with $refs (schemas, a parameter, a response), oneOf, arrays, a path-level parameter, a described
 *  security scheme, servers and x-tagGroups with a sub-tag: the endpoint pages' snapshot fixture. */
export const STORE_30 = `openapi: 3.0.3
info:
  title: Store API
  version: 3.4.0
  description: Create carts, take payments and issue refunds.
servers:
  - url: https://api.eu.store.test
    description: Europe
  - url: https://api.us.store.test
security:
  - bearer: []
x-tagGroups:
  - name: Commerce
    tags: [Carts, Carts/Items]
tags:
  - name: Carts
  - name: Carts/Items
paths:
  /v1/carts:
    post:
      tags: [Carts]
      operationId: createCart
      summary: Create a cart
      description: Creates an empty cart for the signed-in customer.
      parameters:
        - $ref: "#/components/parameters/RequestId"
      requestBody:
        required: true
        content:
          application/json:
            schema:
              $ref: "#/components/schemas/CartInput"
      responses:
        "201":
          description: Created
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/Cart"
        "401":
          $ref: "#/components/responses/Unauthorized"
        "422":
          description: Invalid cart
          content:
            application/json:
              schema:
                $ref: "#/components/schemas/Error"
  /v1/carts/{cartId}/items:
    parameters:
      - name: cartId
        in: path
        required: true
        description: The cart's id.
        schema:
          type: string
    get:
      tags: [Carts/Items]
      operationId: listItems
      summary: List items
      parameters:
        - name: limit
          in: query
          schema: { type: integer, minimum: 1, maximum: 100, default: 20 }
      responses:
        "200":
          description: The items
          content:
            application/json:
              schema:
                type: array
                items:
                  $ref: "#/components/schemas/Item"
        "401":
          $ref: "#/components/responses/Unauthorized"
components:
  securitySchemes:
    bearer:
      type: http
      scheme: bearer
      description: A token from the Authentication guide.
  parameters:
    RequestId:
      name: X-Request-Id
      in: header
      schema: { type: string, format: uuid }
  responses:
    Unauthorized:
      description: No valid token
      content:
        application/json:
          schema:
            $ref: "#/components/schemas/Error"
  schemas:
    CartInput:
      type: object
      required: [currency]
      properties:
        currency:
          type: string
          description: ISO 4217 code.
          example: EUR
        customerId:
          type: string
          description: Owner of the cart.
        payment:
          oneOf:
            - $ref: "#/components/schemas/Card"
            - $ref: "#/components/schemas/BankTransfer"
        tags:
          type: array
          items: { type: string }
    Cart:
      type: object
      required: [id, currency, items]
      properties:
        id: { type: string, readOnly: true, example: c_8f2a }
        currency: { type: string, example: EUR }
        items:
          type: array
          items:
            $ref: "#/components/schemas/Item"
    Item:
      type: object
      required: [sku, quantity]
      properties:
        sku: { type: string }
        quantity: { type: integer, minimum: 1 }
    Card:
      type: object
      title: Card
      required: [type, number]
      properties:
        type: { type: string, enum: [card] }
        number: { type: string }
    BankTransfer:
      type: object
      required: [type, iban]
      properties:
        type: { type: string, enum: [bank_transfer] }
        iban: { type: string }
    Error:
      type: object
      required: [error]
      properties:
        error: { type: string }
`;

/** OpenAPI 3.0 requires an operation's responses: this one has none. */
export const INVALID_30 = `openapi: 3.0.3
info:
  title: Broken
  version: "1"
paths:
  /pets:
    get:
      summary: No responses
`;
