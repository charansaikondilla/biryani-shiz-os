package com.biryanishiz.printer

// Capacitor plugin: sends ESC/POS bytes to a paired Bluetooth (SPP) receipt printer.
// STATUS: written against the Capacitor 6 plugin API and Android Bluetooth Classic SPP. NOT yet tested on
// hardware — the printer model/protocol is an open owner decision. Validate paper width, QR command support,
// code page / local-language characters and Android 12+ permissions on the actual device before go-live.
// A successful socket write does NOT prove paper printed: the web app asks the operator to confirm.

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothManager
import android.content.Context
import android.os.Build
import android.util.Base64
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import java.util.UUID
import java.util.concurrent.Executors

@CapacitorPlugin(
    name = "BiryaniPrinter",
    permissions = [Permission(strings = [Manifest.permission.BLUETOOTH_CONNECT], alias = "bt")]
)
class BiryaniPrinterPlugin : Plugin() {
    private val spp: UUID = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB")
    private val io = Executors.newSingleThreadExecutor() // serialises jobs: one printer, one job at a time

    @SuppressLint("MissingPermission")
    @PluginMethod
    fun printEscPos(call: PluginCall) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && getPermissionState("bt") != com.getcapacitor.PermissionState.GRANTED) {
            requestPermissionForAlias("bt", call, "afterPermission"); return
        }
        doPrint(call)
    }

    @com.getcapacitor.annotation.PermissionCallback
    private fun afterPermission(call: PluginCall) {
        if (getPermissionState("bt") == com.getcapacitor.PermissionState.GRANTED) doPrint(call)
        else call.resolve(JSObject().put("ok", false).put("error", "Bluetooth permission denied"))
    }

    @SuppressLint("MissingPermission")
    private fun doPrint(call: PluginCall) {
        val payload = call.getString("payloadBase64") ?: return call.reject("payloadBase64 required")
        val address = call.getString("address") ?: context.getSharedPreferences("printer", Context.MODE_PRIVATE).getString("address", null)
            ?: return call.resolve(JSObject().put("ok", false).put("error", "No printer paired in settings"))
        io.execute {
            try {
                val adapter = (context.getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager).adapter
                val device = adapter.getRemoteDevice(address)
                device.createRfcommSocketToServiceRecord(spp).use { socket ->
                    adapter.cancelDiscovery()
                    socket.connect()
                    socket.outputStream.write(Base64.decode(payload, Base64.DEFAULT))
                    socket.outputStream.flush()
                    Thread.sleep(300)
                }
                call.resolve(JSObject().put("ok", true))
            } catch (e: Exception) {
                call.resolve(JSObject().put("ok", false).put("error", e.message ?: "print failed"))
            }
        }
    }

    @PluginMethod
    fun setPrinter(call: PluginCall) {
        val address = call.getString("address") ?: return call.reject("address required")
        context.getSharedPreferences("printer", Context.MODE_PRIVATE).edit().putString("address", address).apply()
        call.resolve()
    }
}
