---
title: 'API'
---

Immich uses the [OpenAPI](https://swagger.io/specification/) standard to generate API documentation. To view the published docs see [here](https://api.immich.app/).

## Validation errors

Invalid requests get a `400` with a `ValidationErrorResponseDto` body. Each issue has a `path`, a [Zod](https://zod.dev/error-customization) `code`, an English `message` and, where they apply, the rule's parameters:

```json
{
  "message": "Validation failed",
  "errors": [
    {
      "code": "too_small",
      "path": ["oauth", "timeout"],
      "message": "Too small: expected number to be >=1",
      "minimum": 1,
      "inclusive": true
    }
  ]
}
```

## Generator

The spec, `open-api/immich-openapi-specs.json`, is generated from the server's controllers and their [Zod](https://zod.dev) request and response schemas. After changing a controller or DTO, regenerate the spec and both clients:

```bash
mise //:open-api
```

This builds the server, writes the spec, and generates the TypeScript SDK (with [`oazapfts`](https://github.com/oazapfts/oazapfts)) and the Dart client (with [`openapi-generator`](https://openapi-generator.tech)). The tools are installed by mise.
