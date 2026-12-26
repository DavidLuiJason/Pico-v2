package com.pico.companion.network

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

enum class NetworkState {
    OFFLINE,
    CONNECTED_NO_INTERNET,
    VALIDATED_INTERNET
}

/**
 * Observes real Android ConnectivityManager state, distinguishing between
 * no network, unvalidated Wi-Fi/captive portal, and validated internet access.
 */
class ConnectivityObserver(context: Context) {
    private val connectivityManager =
        context.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager

    private val _state = MutableStateFlow(currentNetworkState())
    val state: StateFlow<NetworkState> = _state.asStateFlow()

    private val callback = object : ConnectivityManager.NetworkCallback() {
        override fun onAvailable(network: Network) {
            _state.value = currentNetworkState()
        }

        override fun onCapabilitiesChanged(network: Network, networkCapabilities: NetworkCapabilities) {
            _state.value = classify(networkCapabilities)
        }

        override fun onLost(network: Network) {
            _state.value = currentNetworkState()
        }
    }

    fun start() {
        val request = NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build()
        runCatching { connectivityManager.registerNetworkCallback(request, callback) }
    }

    fun stop() {
        runCatching { connectivityManager.unregisterNetworkCallback(callback) }
    }

    fun currentNetworkState(): NetworkState {
        val network = connectivityManager.activeNetwork ?: return NetworkState.OFFLINE
        val caps = connectivityManager.getNetworkCapabilities(network) ?: return NetworkState.OFFLINE
        return classify(caps)
    }

    private fun classify(caps: NetworkCapabilities): NetworkState {
        if (!caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
            return NetworkState.OFFLINE
        }
        return if (caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) {
            NetworkState.VALIDATED_INTERNET
        } else {
            NetworkState.CONNECTED_NO_INTERNET
        }
    }
}
