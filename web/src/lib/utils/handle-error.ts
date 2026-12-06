import { isHttpError } from '@immich/sdk';
import { toastManager } from '@immich/ui';

// keeps very long errors (e.g. many validation errors at once) from flooding the toast
const MAX_SERVER_ERROR_LENGTH = 200;

export function truncateServerErrorMessage(message: string, maxLength = MAX_SERVER_ERROR_LENGTH) {
  if (message.length <= maxLength) {
    return message;
  }

  // look one character past the limit so a space exactly at the limit counts as a word boundary
  const boundary = message.slice(0, maxLength + 1).lastIndexOf(' ');
  // fall back to a hard cut if the only boundary would throw away most of the message
  const end = boundary > maxLength / 2 ? boundary : maxLength;
  return `${message.slice(0, end).trimEnd()}…`;
}

export function getServerErrorMessage(error: unknown) {
  if (!isHttpError(error)) {
    return;
  }

  // errors for endpoints without return types aren't parsed as json
  let data = error.data;
  if (typeof data === 'string') {
    try {
      data = JSON.parse(data);
    } catch {
      // Not a JSON string
    }
  }

  if (Array.isArray(data?.errors) && data.errors.length > 0) {
    const details = data.errors
      .map(({ path, message }) => {
        const field = path
          .map((segment, i) => (typeof segment === 'number' ? `[${segment}]` : i === 0 ? segment : `.${segment}`))
          .join('');
        return field ? `${field}: ${message}` : message;
      })
      .join(', ');
    return `${data.message}: ${details}`;
  }

  return data?.message || error.message;
}

function standardizeError(error: unknown) {
  return error instanceof Error ? error : new Error(String(error));
}

export function handleError(error: unknown, localizedMessage: string, options?: { notify?: boolean }) {
  const { notify = true } = options ?? {};
  const standardizedError = standardizeError(error);
  if (standardizedError.name === 'AbortError') {
    return;
  }

  console.error(`[handleError]: ${standardizedError}`, error, standardizedError.stack);

  try {
    let serverMessage = getServerErrorMessage(error);
    if (serverMessage) {
      serverMessage = `${truncateServerErrorMessage(serverMessage)}\n(Immich Server Error)`;
    }

    const errorMessage = serverMessage || localizedMessage;

    if (notify) {
      toastManager.danger(errorMessage);
    }

    return errorMessage;
  } catch (error) {
    console.error(error);
    return localizedMessage;
  }
}

export async function handleErrorAsync<T>(fn: () => Promise<T>, localizedMessage: string): Promise<T | undefined> {
  try {
    return await fn();
  } catch (error: unknown) {
    handleError(error, localizedMessage);
    return;
  }
}
