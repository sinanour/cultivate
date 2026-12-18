/**
 * A test double standing in for a dependency, typed as whatever the code under test expects there: the type comes
 * from where it is passed or assigned. It implements only what the test exercises, so anything else fails when it is
 * called rather than when it is compiled. Without an implementation it is null, for a dependency the test never uses.
 *
 * @example new ActivityService(stub(mockRepository), stub())
 */
export function stub<T>(implementation: object | null = null): T {
    return implementation as unknown as T;
}
