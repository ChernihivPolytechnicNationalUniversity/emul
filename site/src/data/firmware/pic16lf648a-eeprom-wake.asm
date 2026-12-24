        #include <p16f648a.inc>
        __CONFIG 0x3F38
        org 0

        movlw   0x07
        movwf   CMCON
        clrf    PORTA
        clrf    PORTB           ; RB6 stays low until readback succeeds
        bcf     PIR1,EEIF
        bcf     INTCON,GIE      ; Wake without vectoring to 0004h
        bsf     INTCON,PEIE
        banksel TRISB
        clrf    TRISA
        clrf    TRISB
        bsf     PIE1,EEIE
        movlw   0xFF            ; Last of the 256 EEPROM bytes
        movwf   EEADR
        movlw   0x5A
        movwf   EEDATA
        bsf     EECON1,WREN
        movlw   0x55
        movwf   EECON2
        movlw   0xAA
        movwf   EECON2
        bsf     EECON1,WR
        sleep                   ; Wait for the EEPROM completion flag
        nop
        bcf     EECON1,WREN
        bsf     EECON1,RD
        movf    EEDATA,W
        xorlw   0x5A
        banksel PORTB
        bcf     PIR1,EEIF
        btfsc   STATUS,Z
        bsf     PORTB,6         ; High only on a byte-for-byte match
active  goto    active
        end
