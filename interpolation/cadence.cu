#include <cstdint>
#include <cuda_runtime.h>
#include <stdexcept>

static void checked(cudaError_t status) {
    if (status != cudaSuccess)
        throw std::runtime_error(cudaGetErrorString(status));
}
__global__ static void compare_plane(const uint8_t *a, int pitch_a, const uint8_t *b, int pitch_b,
                                     int width, int height, int *different) {
    int x = blockIdx.x * blockDim.x + threadIdx.x;
    int y = blockIdx.y * blockDim.y + threadIdx.y;
    bool mismatch = x < width && y < height && a[y * pitch_a + x] != b[y * pitch_b + x];
    if (__syncthreads_or(mismatch) && threadIdx.x == 0 && threadIdx.y == 0)
        atomicExch(different, 1);
}
bool cuda_identical(uint8_t *const *a, const int *ap, uint8_t *const *b, const int *bp, int width,
                    int height) {
    // Process lifetime is one preflight. Copy just one scalar back per comparison.
    static int *different = nullptr;
    if (!different)
        checked(cudaMalloc(&different, sizeof(int)));
    checked(cudaMemset(different, 0, sizeof(int)));
    for (int i = 0; i < 2; ++i) {
        int rows = height >> i;
        compare_plane<<<dim3((width + 31) / 32, (rows + 7) / 8), dim3(32, 8)>>>(
            a[i], ap[i], b[i], bp[i], width, rows, different);
        checked(cudaGetLastError());
    }
    int result;
    checked(cudaMemcpy(&result, different, sizeof(result), cudaMemcpyDeviceToHost));
    return !result;
}
