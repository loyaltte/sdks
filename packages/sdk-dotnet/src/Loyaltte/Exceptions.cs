using System;
using System.Collections.Generic;
using System.Text.Json;

namespace Loyaltte
{
    /// <summary>Base class of every error this SDK raises about a call. None of them ever carries the secret key.</summary>
    public class LoyaltteException : Exception
    {
        private static readonly IReadOnlyDictionary<string, JsonElement> NoFields = new Dictionary<string, JsonElement>();

        /// <summary>Creates the exception.</summary>
        public LoyaltteException(
            string message,
            int? status = null,
            string? code = null,
            IReadOnlyDictionary<string, JsonElement>? fields = null,
            string? requestId = null,
            TimeSpan? retryAfter = null)
            : base(message)
        {
            Status = status;
            Code = code;
            Fields = fields ?? NoFields;
            RequestId = requestId;
            RetryAfter = retryAfter;
        }

        /// <summary>The HTTP status, when there was an answer.</summary>
        public int? Status { get; }

        /// <summary>The API's error code, e.g. VALIDATION_FAILED.</summary>
        public string? Code { get; }

        /// <summary>Each invalid input (validation) or the missing permission (<c>scope</c>).</summary>
        public IReadOnlyDictionary<string, JsonElement> Fields { get; }

        /// <summary>Quote this when you contact support.</summary>
        public string? RequestId { get; }

        /// <summary>The Retry-After the server sent, when it sent one.</summary>
        public TimeSpan? RetryAfter { get; }

        /// <summary>
        /// On bills and returns: the Idempotency-Key the call used. Pass it to a later attempt so the
        /// operation cannot be recorded twice.
        /// </summary>
        public string? IdempotencyKey { get; internal set; }

        internal static IReadOnlyDictionary<string, JsonElement> Field(string name, string reason) =>
            new Dictionary<string, JsonElement> { [name] = JsonSerializer.SerializeToElement(reason) };

        /// <inheritdoc />
        public override string ToString()
        {
            var text = GetType().Name + ": " + Message;
            if (Status != null) text += " (HTTP " + Status + (Code != null ? ", " + Code : "") + ")";
            else if (Code != null) text += " (" + Code + ")";
            if (RequestId != null) text += " [request " + RequestId + "]";
            return text;
        }
    }

    /// <summary>401: no key, or the key is revoked, expired or mistyped.</summary>
    public sealed class AuthenticationException : LoyaltteException
    {
        /// <inheritdoc cref="LoyaltteException(string,int?,string?,IReadOnlyDictionary{string,JsonElement}?,string?,TimeSpan?)" />
        public AuthenticationException(string message, int? status = null, string? code = null, IReadOnlyDictionary<string, JsonElement>? fields = null, string? requestId = null, TimeSpan? retryAfter = null)
            : base(message, status, code, fields, requestId, retryAfter) { }
    }

    /// <summary>403: the key lacks the permission (<c>Fields["scope"]</c> names it), or the plan lacks the feature.</summary>
    public sealed class PermissionDeniedException : LoyaltteException
    {
        /// <inheritdoc cref="LoyaltteException(string,int?,string?,IReadOnlyDictionary{string,JsonElement}?,string?,TimeSpan?)" />
        public PermissionDeniedException(string message, int? status = null, string? code = null, IReadOnlyDictionary<string, JsonElement>? fields = null, string? requestId = null, TimeSpan? retryAfter = null)
            : base(message, status, code, fields, requestId, retryAfter) { }
    }

    /// <summary>404: not found, or not in this key's account.</summary>
    public sealed class NotFoundException : LoyaltteException
    {
        /// <inheritdoc cref="LoyaltteException(string,int?,string?,IReadOnlyDictionary{string,JsonElement}?,string?,TimeSpan?)" />
        public NotFoundException(string message, int? status = null, string? code = null, IReadOnlyDictionary<string, JsonElement>? fields = null, string? requestId = null, TimeSpan? retryAfter = null)
            : base(message, status, code, fields, requestId, retryAfter) { }
    }

    /// <summary>409: e.g. a bill number used for a different bill, or an Idempotency-Key reused with another body.</summary>
    public sealed class ConflictException : LoyaltteException
    {
        /// <inheritdoc cref="LoyaltteException(string,int?,string?,IReadOnlyDictionary{string,JsonElement}?,string?,TimeSpan?)" />
        public ConflictException(string message, int? status = null, string? code = null, IReadOnlyDictionary<string, JsonElement>? fields = null, string? requestId = null, TimeSpan? retryAfter = null)
            : base(message, status, code, fields, requestId, retryAfter) { }
    }

    /// <summary>400 or 422: <see cref="LoyaltteException.Fields"/> names each invalid input.</summary>
    public sealed class ValidationException : LoyaltteException
    {
        /// <inheritdoc cref="LoyaltteException(string,int?,string?,IReadOnlyDictionary{string,JsonElement}?,string?,TimeSpan?)" />
        public ValidationException(string message, int? status = null, string? code = null, IReadOnlyDictionary<string, JsonElement>? fields = null, string? requestId = null, TimeSpan? retryAfter = null)
            : base(message, status, code, fields, requestId, retryAfter) { }
    }

    /// <summary>Contract factory for a local refusal: status null, code INVALID_ARGUMENT.</summary>
    internal static class Invalid
    {
        public static ValidationException Argument(string message, string field, string reason) =>
            new ValidationException(message, null, "INVALID_ARGUMENT", LoyaltteException.Field(field, reason));
    }

    /// <summary>429: wait <see cref="LoyaltteException.RetryAfter"/>.</summary>
    public sealed class RateLimitException : LoyaltteException
    {
        /// <inheritdoc cref="LoyaltteException(string,int?,string?,IReadOnlyDictionary{string,JsonElement}?,string?,TimeSpan?)" />
        public RateLimitException(string message, int? status = null, string? code = null, IReadOnlyDictionary<string, JsonElement>? fields = null, string? requestId = null, TimeSpan? retryAfter = null)
            : base(message, status, code, fields, requestId, retryAfter) { }
    }

    /// <summary>5xx (and any other unexpected answer): Loyaltte failed to answer properly.</summary>
    public sealed class ApiException : LoyaltteException
    {
        /// <inheritdoc cref="LoyaltteException(string,int?,string?,IReadOnlyDictionary{string,JsonElement}?,string?,TimeSpan?)" />
        public ApiException(string message, int? status = null, string? code = null, IReadOnlyDictionary<string, JsonElement>? fields = null, string? requestId = null, TimeSpan? retryAfter = null)
            : base(message, status, code, fields, requestId, retryAfter) { }
    }

    /// <summary>No answer: DNS, connect, TLS, reset or timeout. The request may or may not have been processed.</summary>
    public sealed class ApiConnectionException : LoyaltteException
    {
        /// <inheritdoc cref="LoyaltteException(string,int?,string?,IReadOnlyDictionary{string,JsonElement}?,string?,TimeSpan?)" />
        public ApiConnectionException(string message, int? status = null, string? code = null, IReadOnlyDictionary<string, JsonElement>? fields = null, string? requestId = null, TimeSpan? retryAfter = null)
            : base(message, status, code, fields, requestId, retryAfter) { }
    }

    /// <summary>The webhook's signature is missing, malformed, wrong or outside the tolerance window.</summary>
    public sealed class WebhookSignatureException : LoyaltteException
    {
        /// <summary>Creates the exception.</summary>
        public WebhookSignatureException(string message, string? code = null) : base(message, code: code) { }
    }
}
